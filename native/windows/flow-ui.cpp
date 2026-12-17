// A short-lived UI Automation client for Craft Flow. One transaction is
// carried over private child stdio. No hotkeys, clipboard, browser debugger,
// network listener, password input, or arbitrary executable/URL dispatch.
#define UNICODE
#define _UNICODE
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <uiautomation.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <knownfolders.h>
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <map>
#include <string>
#include <utility>
#include <vector>

namespace {
using std::string;
using std::wstring;
using std::vector;
using std::to_string;
using Element = IUIAutomationElement;
struct Failure { const char *code; };
[[noreturn]] void fail(const char *code = "PAGE") { throw Failure{code}; }
void require(bool ok, const char *code = "PAGE") { if (!ok) fail(code); }
void check(HRESULT hr, const char *code = "PAGE") {
  if (hr == E_ACCESSDENIED) fail("PERMISSION");
  if (FAILED(hr)) fail(code);
}

// Keep apartment lifetime outside all interface references.
struct Apartment {
  explicit Apartment(DWORD model = COINIT_MULTITHREADED) { check(CoInitializeEx(nullptr, model)); }
  ~Apartment() { CoUninitialize(); }
};
template<class T> struct Com {
  T *p = nullptr;
  Com() = default;
  Com(const Com &o) : p(o.p) { if (p) p->AddRef(); }
  Com(Com &&o) noexcept : p(std::exchange(o.p, nullptr)) {}
  Com &operator=(Com o) noexcept { std::swap(p, o.p); return *this; }
  ~Com() { if (p) p->Release(); }
  T *operator->() const { require(p != nullptr); return p; }
  explicit operator bool() const { return p != nullptr; }
  void **out() { require(!p); return reinterpret_cast<void **>(&p); }
};
struct Variant {
  VARIANT v{};
  Variant() = default;
  Variant(const Variant &) = delete;
  ~Variant() { VariantClear(&v); }
};
struct Bstr {
  BSTR p = nullptr;
  ~Bstr() { SysFreeString(p); }
  wstring str() const { return p ? wstring(p, SysStringLen(p)) : wstring(); }
};
struct Handle {
  HANDLE h;
  ~Handle() { if (h) CloseHandle(h); }
};

string utf8(const wstring &v) {
  if (v.empty()) return {};
  require(v.size() <= 65536);
  int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, v.data(), int(v.size()), nullptr, 0, nullptr, nullptr);
  require(size > 0);
  string out(size_t(size), '\0');
  require(WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, v.data(), int(v.size()), out.data(), size, nullptr, nullptr) == size);
  return out;
}
wstring decode(const string &hex) {
  require(hex.size() % 2 == 0 && hex.size() <= 48000, "INPUT");
  if (hex.empty()) return {};
  auto digit = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    fail("INPUT");
  };
  string raw;
  for (size_t i = 0; i < hex.size(); i += 2) {
    const int c = digit(hex[i]) * 16 + digit(hex[i+1]);
    require(c != 0, "INPUT");
    raw.push_back(char(c));
  }
  int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, raw.data(), int(raw.size()), nullptr, 0);
  require(size > 0 && size <= 6000, "INPUT");
  wstring out(size_t(size), 0);
  require(MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, raw.data(), int(raw.size()), out.data(), size) == size, "INPUT");
  return out;
}
string quote(const wstring &v) {
  static const char hex[] = "0123456789abcdef";
  string out = "\"";
  for (char byte : utf8(v)) {
    const unsigned char c = static_cast<unsigned char>(byte);
    if (c == '"' || c == '\\') out += '\\';
    if (c < 32) { out += "\\u00"; out += hex[c >> 4]; out += hex[c & 15]; }
    else out.push_back(char(c));
  }
  return out + "\"";
}
const char *boolean(bool value) { return value ? "true" : "false"; }

wstring folder(REFKNOWNFOLDERID id) {
  PWSTR raw = nullptr;
  const HRESULT hr = SHGetKnownFolderPath(id, KF_FLAG_DONT_VERIFY, nullptr, &raw);
  const wstring path = SUCCEEDED(hr) && raw ? raw : L"";
  CoTaskMemFree(raw);
  return path;
}
// Standalone STA dialog. No path is accepted from the app or the web page.
string chooseDownloads() {
  Com<IFileOpenDialog> dialog;
  check(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_IFileOpenDialog, dialog.out()));
  DWORD options = 0;
  check(dialog->GetOptions(&options));
  check(dialog->SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST |
                           FOS_NOCHANGEDIR | FOS_DONTADDTORECENT));
  check(dialog->SetTitle(L"Craft Flow - Choose Chrome download folder / 选择 Chrome 下载文件夹"));
  const HRESULT shown = dialog->Show(nullptr);
  if (shown == HRESULT_FROM_WIN32(ERROR_CANCELLED)) return "{\"cancelled\":true}";
  check(shown);
  Com<IShellItem> item;
  check(dialog->GetResult(&item.p));
  PWSTR raw = nullptr;
  check(item->GetDisplayName(SIGDN_FILESYSPATH, &raw));
  const wstring path = raw ? raw : L"";
  CoTaskMemFree(raw);
  require(path.size() > 3 && path[1] == L':' && path[2] == L'\\');
  const auto drive = GetDriveTypeW(path.substr(0,3).c_str());
  require(drive == DRIVE_FIXED || drive == DRIVE_REMOVABLE);
  return "{\"directory\":" + quote(path) + "}";
}
vector<wstring> installations() {
  vector<wstring> paths;
  for (auto id : {&FOLDERID_ProgramFiles, &FOLDERID_ProgramFilesX86, &FOLDERID_LocalAppData}) {
    auto path = folder(*id);
    if (path.empty()) continue;
    path += L"\\Google\\Chrome\\Application\\chrome.exe";
    DWORD flags = GetFileAttributesW(path.c_str());
    if (flags != INVALID_FILE_ATTRIBUTES && !(flags & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))) paths.push_back(path);
  }
  return paths;
}

enum class Route { Other, Home, Project, Music };
Route route(const wstring &url) {
  const wstring music = L"https://www.flowmusic.app/session/";
  const bool session = url.compare(0, music.size(), music) == 0;
  const wstring host = session ? music : L"https://flow.google.com/";
  if (url.compare(0, host.size(), host) != 0) return Route::Other;
  size_t pos = host.size();
  if (!session && url.compare(pos, 2, L"u/") == 0) {
    pos += 2;
    const auto end = url.find(L'/', pos);
    if (end == wstring::npos || end == pos || end - pos > 2 ||
        (end - pos > 1 && url[pos] == L'0') || url.find_first_not_of(L"0123456789", pos) != end) return Route::Other;
    pos = end + 1;
  }
  if (!session) {
    if (pos == url.size()) return Route::Home;
    if (url.compare(pos, 8, L"project/") != 0) return Route::Other;
    pos += 8;
  }
  if (url.size() < pos + 36) return Route::Other;
  size_t end = pos + 36;
  if (end < url.size() && url[end] == L'/') ++end;
  if (session && url.size() == end + 7 && url.compare(end, 7, L"?t=true") == 0) end += 7;
  if (url.size() != end) return Route::Other;
  for (size_t i = 0; i < 36; i++) {
    wchar_t c = url[pos + i];
    bool dash = (i == 8 || i == 13 || i == 18 || i == 23);
    if (dash ? c != L'-' : !((c >= L'0' && c <= L'9') || (c >= L'a' && c <= L'f'))) return Route::Other;
  }
  return session ? Route::Music : Route::Project;
}

struct Window {
  HWND hwnd;
  DWORD pid;
  string id() const { return to_string(reinterpret_cast<uintptr_t>(hwnd)); }
  string fields() const { return "\"pid\":" + to_string(pid) + ",\"window\":\"" + id() + "\""; }
};
struct Desktop {
  const vector<wstring> chrome = installations();

  bool chromeWindow(HWND hwnd, DWORD *pid) const {
    wchar_t klass[64]{};
    if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) || !GetClassNameW(hwnd, klass, 64) ||
        wcscmp(klass, L"Chrome_WidgetWin_1") != 0 || !GetWindowThreadProcessId(hwnd, pid)) return false;
    Handle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, *pid)};
    if (!process.h) return false;
    wchar_t executable[4096]{};
    DWORD len = 4096;
    if (!QueryFullProcessImageNameW(process.h, 0, executable, &len)) return false;
    return std::any_of(chrome.begin(), chrome.end(), [&](const auto &p){return _wcsicmp(executable, p.c_str()) == 0;});
  }
  vector<Window> list() const {
    struct State {
      const Desktop *desktop;
      vector<Window> found;
    } state{this, {}};
    BOOL ok = EnumWindows([](HWND win, LPARAM context) -> BOOL {
      auto &s = *reinterpret_cast<State *>(context);
      DWORD pid = 0;
      try {
        if (s.desktop->chromeWindow(win, &pid)) s.found.push_back({win,pid});
        return s.found.size() <= 128;
      } catch (...) { return FALSE; }
    }, reinterpret_cast<LPARAM>(&state));
    require(ok, "WINDOW");
    return std::move(state.found);
  }
  Window match(const wstring &pid, const wstring &id) const {
    for (Window w : list()) {
      if (to_string(w.pid) == utf8(pid) && w.id() == utf8(id)) return w;
    }
    return {nullptr, 0};
  }
  static wstring title(Window w) {
    wchar_t caption[1024]{};
    const auto len = GetWindowTextW(w.hwnd, caption, 1024);
    return len > 0 ? wstring(caption, size_t(len)) : L"";
  }
  static bool ordinary(const wstring &caption) {
    return !caption.empty() && caption.find(L"Incognito") == wstring::npos &&
      caption.find(L"无痕") == wstring::npos && caption.find(L"無痕") == wstring::npos;
  }
  static bool possibleFlow(Window w) {
    const auto s = title(w);
    return ordinary(s) && (s.find(L"Flow") != wstring::npos || s.find(L"flow.google.com") != wstring::npos);
  }
  string open(const wstring &url) const {
    require(!chrome.empty() && (url == L"https://flow.google.com/" || route(url) == Route::Project), "WINDOW");
    auto before = list();
    const auto &exe = chrome.front();
    wstring cmd = L"\"" + exe + L"\" --new-window \"" + url + L"\"";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION info{};
    require(CreateProcessW(exe.c_str(), cmd.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &startup, &info), "WINDOW");
    CloseHandle(info.hThread);
    CloseHandle(info.hProcess);
    HWND seen = nullptr;
    for (int i = 0; i < 60; ++i) {
      Sleep(120);
      auto after = list();
      vector<Window> added;
      for (Window w : after) {
        if (std::none_of(before.begin(), before.end(), [w](Window old){return old.hwnd == w.hwnd && old.pid == w.pid;})) added.push_back(w);
      }
      require(added.size() <= 1, "WINDOW");
      if (added.size() == 1 && after.front().hwnd == added.front().hwnd && ordinary(title(added.front()))) {
        if (seen == added.front().hwnd) return "{\"target\":{" + added.front().fields() + ",\"opened\":true}}";
        seen = added.front().hwnd;
      } else seen = nullptr;
    }
    fail("WINDOW");
  }
};

// Chrome's top-level UIA Document exposes its URL through the Value pattern.
// Do not use page text, a URL bar, a hyperlink, or an embedded frame as origin.
string runtimeId(SAFEARRAY *array) {
  require(array && SafeArrayGetDim(array) == 1 && SafeArrayGetElemsize(array) == sizeof(LONG));
  LONG lo=0, hi=0;
  check(SafeArrayGetLBound(array, 1, &lo));
  check(SafeArrayGetUBound(array, 1, &hi));
  require(lo == 0 && hi > 0 && hi < 64);
  string out;
  for (LONG i=lo; i<=hi; ++i) {
    LONG part=0;
    check(SafeArrayGetElement(array, &i, &part));
    if (i != lo) out += '.';
    out += to_string(part);
  }
  return out;
}
string currentId(Element *el) {
  Variant id;
  id.v.vt = VT_ARRAY | VT_I4;
  check(el->GetRuntimeId(&id.v.parray), "CHANGED");
  return runtimeId(id.v.parray);
}
string cachedId(Element *el) {
  Variant id;
  if (FAILED(el->GetCachedPropertyValue(UIA_RuntimeIdPropertyId, &id.v)) ||
      id.v.vt != (VT_ARRAY | VT_I4)) return currentId(el);
  return runtimeId(id.v.parray);
}
int cachedNumber(Element *el, PROPERTYID id) {
  Variant value;
  if (FAILED(el->GetCachedPropertyValueEx(id, TRUE, &value.v))) return -1;
  if (value.v.vt == VT_I4) return value.v.lVal;
  if (value.v.vt == VT_BOOL) return value.v.boolVal != VARIANT_FALSE;
  return -1;
}
bool chromeInternalDocument(Element *doc) {
  for (auto id : {UIA_ValueValuePropertyId, UIA_LegacyIAccessibleValuePropertyId}) {
    Variant prop;
    if (FAILED(doc->GetCurrentPropertyValueEx(id, TRUE, &prop.v)) ||
        prop.v.vt != VT_BSTR || !prop.v.bstrVal || !SysStringLen(prop.v.bstrVal)) continue;
    wstring url(prop.v.bstrVal, SysStringLen(prop.v.bstrVal));
    // Chrome exposes built-in browser chrome WebUI frames (e.g. chrome://newtab-footer/)
    // as live UIA Documents alongside the active web page. Skip only those internal
    // documents so real split-view or duplicate web documents still fail MULTIPLE.
    return (url.size() >= 9 && _wcsnicmp(url.c_str(), L"chrome://", 9) == 0) ||
           (url.size() >= 19 && _wcsnicmp(url.c_str(), L"chrome-untrusted://", 19) == 0);
  }
  return false;
}
wstring currentUrl(Element *doc) {
  for (auto id : {UIA_ValueValuePropertyId, UIA_LegacyIAccessibleValuePropertyId}) {
    Variant prop;
    if (FAILED(doc->GetCurrentPropertyValueEx(id, TRUE, &prop.v)) ||
        prop.v.vt != VT_BSTR || !prop.v.bstrVal || !SysStringLen(prop.v.bstrVal)) continue;
    wstring url(prop.v.bstrVal, SysStringLen(prop.v.bstrVal));
    // Login redirects can append home-page query parameters. They are
    // neither transmitted nor used to select a project.
    const auto suffix = url.find(L'?');
    if (suffix != wstring::npos && route(url.substr(0,suffix)) == Route::Home) url.resize(suffix);
    require(route(url) != Route::Other, "CHANGED");
    return url;
  }
  fail("PAGE");
}
struct Document {
  Window window;
  Com<Element> element;
  string id;
  wstring url;
  bool same(const Document &other) const {
    return window.hwnd == other.window.hwnd && window.pid == other.window.pid && id == other.id && url == other.url;
  }
};
// Chrome MultiContentsView can have several hidden Document placeholders.
// Only an explicit false is safe to skip. Missing UIA data is ambiguous.
enum class DocumentKind { placeholder, web, unknown, multiple };
constexpr DocumentKind documentKind(int control, bool alreadyFound) {
  if (control == 0) return DocumentKind::placeholder;
  if (control != 1) return DocumentKind::unknown;
  return alreadyFound ? DocumentKind::multiple : DocumentKind::web;
}
static_assert(documentKind(0, false) == DocumentKind::placeholder);
static_assert(documentKind(0, true) == DocumentKind::placeholder);
static_assert(documentKind(1, false) == DocumentKind::web);
static_assert(documentKind(1, true) == DocumentKind::multiple);
static_assert(documentKind(-1, false) == DocumentKind::unknown);

struct Automation {
  Com<IUIAutomation> api;
  Com<IUIAutomationCondition> all;
  Com<IUIAutomationCacheRequest> shell, web;
  Automation() {
    check(CoCreateInstance(CLSID_CUIAutomation8, nullptr, CLSCTX_INPROC_SERVER, IID_IUIAutomation, api.out()));
    check(api->get_RawViewCondition(&all.p));
    for (auto *request : {&shell, &web}) {
      check(api->CreateCacheRequest(&request->p));
      check((*request)->put_TreeFilter(all.p));
      check((*request)->put_TreeScope(TreeScope_Element));
      check((*request)->AddProperty(UIA_ControlTypePropertyId));
    }
    check(shell->AddProperty(UIA_IsControlElementPropertyId));
    // Do not cache Value or Text patterns across the tree. Read only
    // the specifically named non-password creation field, after validation.
    web->AddProperty(UIA_RuntimeIdPropertyId); // Some providers already cache this by default.
    for (int id : {UIA_AriaRolePropertyId, UIA_NamePropertyId,
         UIA_IsPasswordPropertyId, UIA_IsEnabledPropertyId, UIA_ToggleToggleStatePropertyId,
         UIA_SelectionItemIsSelectedPropertyId, UIA_ExpandCollapseExpandCollapseStatePropertyId}) check(web->AddProperty(id));
    // HeadingLevel is available since Windows 10 1809. AriaRole can
    // identify headings independently on providers without that property.
    web->AddProperty(UIA_HeadingLevelPropertyId);
  }
  template<class F> void children(Element *parent, bool inside, int &budget, F visit) const {
    Com<IUIAutomationElementArray> entries;
    check(parent->FindAllBuildCache(TreeScope_Children, all.p, inside ? web.p : shell.p, &entries.p));
    int count = 0;
    check(entries->get_Length(&count));
    require(count >= 0 && count <= budget);
    budget -= count;
    for (int i=0; i<count; ++i) {
      Com<Element> child;
      check(entries->GetElement(i, &child.p));
      int type=0;
      check(child->get_CachedControlType(&type));
      visit(child, type);
    }
  }
  // Outside the document only inspect control type and IsControlElement.
  // Do not descend into Chrome's tab/toolbar or form UI.
  void documents(Element *root, int depth, int &budget, Com<Element> &selected) const {
    require(depth < 28);
    children(root, false, budget, [&](const Com<Element> &e, int type) {
      switch (type) {
        case UIA_DocumentControlTypeId: {
          const int control = cachedNumber(e.p, UIA_IsControlElementPropertyId);
          if (control == 0) break;
          if (control == 1 && chromeInternalDocument(e.p)) break;
          const auto kind = documentKind(control, selected.p != nullptr);
          require(kind != DocumentKind::unknown, "PAGE");
          require(kind != DocumentKind::multiple, "MULTIPLE");
          selected = e;
          break;
        }
        case UIA_GroupControlTypeId: case UIA_CustomControlTypeId:
        case UIA_PaneControlTypeId: case UIA_WindowControlTypeId:
          documents(e.p, depth + 1, budget, selected);
          break;
      }
    });
  }
  Document document(Window window) const {
    require(window.hwnd && Desktop::possibleFlow(window), "CHANGED");
    Com<Element> root, doc;
    check(api->ElementFromHandle(window.hwnd, &root.p), "WINDOW");
    int remaining = 500;
    documents(root.p, 0, remaining, doc);
    require(doc.p != nullptr, "PAGE");
    return {window, doc, currentId(doc.p), currentUrl(doc.p)};
  }
};

const char *controlName(int type) {
  switch (type) {
    case UIA_ButtonControlTypeId: return "Button";
    case UIA_SplitButtonControlTypeId: return "Button";
    case UIA_ComboBoxControlTypeId: return "ComboBox";
    case UIA_CheckBoxControlTypeId: return "CheckBox";
    case UIA_DocumentControlTypeId: return "Document";
    case UIA_ImageControlTypeId: return "Image";
    case UIA_EditControlTypeId: return "Edit";
    case UIA_GroupControlTypeId: return "Group";
    case UIA_HyperlinkControlTypeId: return "Hyperlink";
    case UIA_TextControlTypeId: return "Text";
    case UIA_ListItemControlTypeId: return "ListItem";
    case UIA_ListControlTypeId: return "List";
    case UIA_MenuControlTypeId: return "Menu";
    case UIA_MenuItemControlTypeId: return "MenuItem";
    case UIA_RadioButtonControlTypeId: return "RadioButton";
    case UIA_PaneControlTypeId: return "Pane";
    case UIA_TabItemControlTypeId: return "TabItem";
    case UIA_WindowControlTypeId: return "Window";
    case UIA_ProgressBarControlTypeId: return "ProgressBar";
    default: return "Custom";
  }
}
bool equalAny(const wstring &s, std::initializer_list<const wchar_t*> choices);
bool chatLabel(const wstring &label) {
  if (label == L"Describe your goal, @ to add media, / for direct prompting") return true;
  wstring text = label;
  text.erase(std::remove(text.begin(),text.end(),L' '),text.end());
  std::replace(text.begin(),text.end(),L',',L'，');
  auto at = text.find(L'@'), slash = text.find(L'/');
  return at != wstring::npos && slash > at && slash != wstring::npos &&
    equalAny(text.substr(0,at), {L"描述目标，",L"描述你的目标，",L"描述您的目标，",L"描述目标，输入",L"描述你的目标，输入",L"描述您的目标，输入",L"描述目标，使用",L"描述你的目标，使用",L"描述您的目标，使用"}) &&
    equalAny(text.substr(at,slash-at), {L"@添加媒体，",L"@添加素材，",L"@添加媒体，输入",L"@添加素材，输入",L"@添加媒体，使用",L"@添加素材，使用"}) &&
    equalAny(text.substr(slash), {L"/直接输入提示词",L"/直接提示",L"/直接生成",L"/直接输入提示",L"/以直接输入提示词",L"/以直接提示",L"/以直接生成",L"/以直接输入提示"});
}
bool directLabel(const wstring &label) {
  if (label == L"Describe the image" || label == L"Describe the video") return true;
  for (auto prefix : {L"描述", L"描述你", L"描述您"}) {
    for (auto suffix : {L"", L"想要生成的", L"想生成的", L"要生成的"}) {
      wstring start = wstring(prefix) + suffix;
      if (label.compare(0,start.size(),start)==0 && equalAny(label.substr(start.size()),{L"图片",L"图像",L"视频"})) return true;
    }
  }
  return false;
}
bool musicField(const wstring &name) {
  return equalAny(name,{L"Chat message",L"聊天消息",L"聊天訊息"});
}
bool musicSettings(const wstring &name) {
  return equalAny(name,{L"Settings menu",L"设置菜单",L"設定選單"});
}
bool songOptions(const wstring &name) {
  return name.size()>17 && name.compare(0,17,L"More options for ")==0;
}
bool promptLabel(const wstring &label) {
  if (directLabel(label)) return true;
  if (!_wcsicmp(label.c_str(), L"What do you want to create?")) return true;
  if (label.size() < 2 || (label.back() != L'?' && label.back() != L'？')) return false;
  const wstring body = label.substr(0, label.size()-1);
  return body == L"你想创作什么" || body == L"您想创作什么" ||
    body == L"你希望创作什么" || body == L"您希望创作什么";
}
template<class T> Com<T> pattern(Element *e, PATTERNID patternId, const IID &iid) {
  Com<T> result;
  if (FAILED(e->GetCurrentPatternAs(patternId, iid, result.out()))) return {};
  return result;
}
bool promptValue(Element *e, wstring &result) {
  auto value = pattern<IUIAutomationValuePattern>(e, UIA_ValuePatternId, IID_IUIAutomationValuePattern);
  if (!value) return false;
  Bstr text;
  if (FAILED(value->get_CurrentValue(&text.p))) return false;
  result = text.str();
  return true;
}
// A button's SelectionItem state alone says nothing about aria-pressed.
constexpr int selection(bool button, int toggled, int picked) {
  if (button && toggled < 0) return -1;
  if (toggled >= 0 && picked >= 0 && toggled != picked) return -1;
  const int value = toggled >= 0 ? toggled : picked;
  return value == 0 || value == 1 ? value : -1;
}
static_assert(selection(true, 0, -1) == 0 && selection(true, 1, -1) == 1);
static_assert(selection(true, -1, 0) == -1 && selection(true, 2, -1) == -1);
static_assert(selection(true, 0, 1) == -1 && selection(false, -1, 1) == 1);

struct Node {
  Com<Element> el;
  string id, parent;
  int type;
  wstring name, aria;
  bool enabled;
  bool prompt() const {
    return (type == UIA_EditControlTypeId || aria == L"textbox") && promptLabel(name);
  }
  bool chat() const {
    return (type == UIA_EditControlTypeId || aria == L"textbox") && chatLabel(name);
  }
  bool same(const Node &other) const {
    return id == other.id && parent == other.parent && name == other.name && type == other.type && aria == other.aria;
  }
  string json(bool music) const {
    string out = "{\"id\":\"" + id + "\",\"parent\":\"" + parent + "\",\"role\":\"" +
      controlName(type) + "\",\"aria\":" + quote(aria) + ",\"name\":" + quote(name) + ",\"enabled\":" + boolean(enabled);
    const int heading = cachedNumber(el.p, UIA_HeadingLevelPropertyId);
    if (heading >= 80051 && heading <= 80059)
      out += ",\"heading\":true,\"headingLevel\":" + to_string(heading - 80050);
    else if (aria == L"heading") out += ",\"heading\":true";
    const bool choice = type == UIA_CheckBoxControlTypeId || type == UIA_RadioButtonControlTypeId ||
      aria == L"checkbox" || aria == L"radio";
    if (choice || type == UIA_ButtonControlTypeId || aria == L"button") {
      const int selected = selection(!choice, cachedNumber(el.p, UIA_ToggleToggleStatePropertyId),
        cachedNumber(el.p, UIA_SelectionItemIsSelectedPropertyId));
      if (selected >= 0) out += string(",\"selected\":") + boolean(selected == 1);
    }
    wstring value;
    if (music) {
      const int expanded = cachedNumber(el.p, UIA_ExpandCollapseExpandCollapseStatePropertyId);
      if (expanded == ExpandCollapseState_Expanded || expanded == ExpandCollapseState_Collapsed)
        out += string(",\"expanded\":") + boolean(expanded == ExpandCollapseState_Expanded);
      if ((type == UIA_EditControlTypeId || aria == L"textbox") && musicField(name) && promptValue(el.p,value))
        out += ",\"value\":" + quote(value);
      if (type == UIA_GroupControlTypeId || type == UIA_CustomControlTypeId || aria == L"group") {
        Bstr automation;
        if (SUCCEEDED(el->get_CurrentAutomationId(&automation.p)) && automation.str().compare(0,5,L"song-")==0)
          out += ",\"automationId\":" + quote(automation.str());
      }
      if (type == UIA_HyperlinkControlTypeId || aria == L"link") {
        for (auto prop : {UIA_ValueValuePropertyId, UIA_LegacyIAccessibleValuePropertyId}) {
          Variant raw;
          if (FAILED(el->GetCurrentPropertyValueEx(prop,TRUE,&raw.v)) || raw.v.vt != VT_BSTR || !raw.v.bstrVal) continue;
          wstring link(raw.v.bstrVal,SysStringLen(raw.v.bstrVal));
          const wstring host=L"https://www.flowmusic.app/";
          if (link.compare(0,host.size(),host)==0 && link.size()<=100 &&
              link.find_first_of(L"?#") == wstring::npos &&
              (link.compare(host.size(),5,L"song/")==0 || equalAny(name,{L"Profile",L"个人资料",L"個人資料"}))) {
            out += ",\"url\":" + quote(link); break;
          }
        }
      }
      return out + "}";
    }
    if (prompt() && promptValue(el.p, value)) out += ",\"value\":" + quote(value);
    // Never return chat contents or treat a chat as an editable generation prompt.
    if (chat() && promptValue(el.p, value))
      out += string(",\"empty\":") + boolean(value.find_first_not_of(L"\r\n\u200b\ufeff") == wstring::npos) +
        ",\"slash\":" + boolean(value == L"/");
    return out + "}";
  }
};
struct Snapshot {
  Document doc;
  std::map<string,Node> nodes;
  vector<string> order;
  int budget = 2400;
  void capture(const Automation &uia, Element *root, const string &parent, int depth) {
    require(depth <= 64);
    uia.children(root, true, budget, [&](const Com<Element> &e, int type) {
      BOOL password=FALSE, enabled=FALSE;
      if (FAILED(e->get_CachedIsPassword(&password)) || password) return;
      check(e->get_CachedIsEnabled(&enabled));
      Bstr name, aria;
      check(e->get_CachedName(&name.p));
      e->get_CachedAriaRole(&aria.p);
      Node n{e,cachedId(e.p),parent,type,name.str(),aria.str(),enabled != FALSE};
      if (type == UIA_DocumentControlTypeId) return;
      const bool music = route(doc.url)==Route::Music;
      if (music) {
        if ((type==UIA_EditControlTypeId || n.aria==L"textbox") && !musicField(n.name)) return;
        if (n.aria==L"searchbox" || type==UIA_ToolBarControlTypeId) return;
      } else if (n.prompt() || n.chat()) {
        if (route(doc.url) != Route::Project) return;
      } else if (type == UIA_EditControlTypeId ||
                 n.aria == L"textbox" || n.aria == L"searchbox") return;
      require(nodes.emplace(n.id, n).second);
      order.push_back(n.id);
      if (music) {
        if (type!=UIA_TextControlTypeId && type!=UIA_ImageControlTypeId && type!=UIA_HyperlinkControlTypeId &&
            type!=UIA_EditControlTypeId && n.aria!=L"textbox" &&
            (type!=UIA_ButtonControlTypeId || n.name.compare(0,5,L"Play ")==0 || n.name.compare(0,6,L"Pause ")==0))
          capture(uia,e.p,n.id,depth+1);
        return;
      }
      if (n.prompt() || n.chat() || type == UIA_TextControlTypeId || type == UIA_ImageControlTypeId ||
          type == UIA_ButtonControlTypeId || type == UIA_RadioButtonControlTypeId ||
          type == UIA_CheckBoxControlTypeId || type == UIA_MenuItemControlTypeId ||
          type == UIA_HyperlinkControlTypeId || type == UIA_ComboBoxControlTypeId) return;
      capture(uia, e.p, n.id, depth + 1);
    });
  }
  string json() const {
    string out = "{";
    // The new sidebar uses an editable project name. Use the verified web
    // document's accessible title, never a window caption or arbitrary edit.
    Bstr caption;
    if (route(doc.url) == Route::Project && SUCCEEDED(doc.element->get_CurrentName(&caption.p))) {
      const auto title = caption.str();
      if (title.size() <= 340 && title.compare(0, 14, L"Google Flow - ") == 0)
        out += "\"documentTitle\":" + quote(title) + ",";
    }
    out += "\"nodes\":[";
    for (auto &id : order) {
      if (out.back() != '[') out += ',';
      out += nodes.at(id).json(route(doc.url)==Route::Music);
      require(out.size() < 2000000);
    }
    return out + "]}";
  }
};

bool equalAny(const wstring &s, std::initializer_list<const wchar_t*> choices) {
  for (auto *choice : choices) if (_wcsicmp(s.c_str(),choice) == 0) return true;
  return false;
}
bool createButton(const wstring &name) {
  return equalAny(name, {L"New project",L"新建项目",L"创建项目",L"新项目"});
}
bool generateButton(const wstring &name) {
  return equalAny(name, {L"Start generation",L"开始生成"});
}
bool permittedPress(const Node &node, Route scope) {
  const auto type = node.type;
  const auto &role = node.aria, &name = node.name;
  const bool button = type == UIA_ButtonControlTypeId || type == UIA_SplitButtonControlTypeId || role == L"button";
  if (scope == Route::Home) return button && createButton(name);
  if (scope != Route::Project) return false;
  if (button && generateButton(name)) return true;
  if ((button || type == UIA_ComboBoxControlTypeId || role == L"combobox") &&
      equalAny(name, {L"Account details",L"账号详情",L"帳號詳細資料",L"帳戶詳細資料",
        L"Close account panel",L"关闭账号面板",L"關閉帳號面板",L"關閉帳戶面板",
        L"Settings trigger",L"生成设置",L"设置触发器"})) return true;
  if ((button || type == UIA_ComboBoxControlTypeId || role == L"combobox") &&
      equalAny(name, {L"Select model family", L"选择模型系列", L"选择模型"})) return true;
  if (type == UIA_RadioButtonControlTypeId || role == L"radio") {
    wstring count = name;
    count.erase(std::remove(count.begin(), count.end(), L' '), count.end());
    return equalAny(name, {L"Video",L"视频",L"Image",L"图片",L"图像"}) ||
      equalAny(count, {L"x1",L"×1"});
  }
  if (type == UIA_MenuItemControlTypeId || type == UIA_ListItemControlTypeId || role == L"option" ||
      role == L"menuitem" || role == L"menuitemradio" || role == L"menuitemcheckbox") {
    wstring family = name;
    if (family.compare(0, wcslen(L"🍌"), L"🍌") == 0) family.erase(0, family.find_first_not_of(L' ', wcslen(L"🍌")));
    if (equalAny(family, {L"Nano Banana 3",L"Nano Banana 2",L"Nano Banana Pro",L"Nano Banana",L"Imagen 4",
      L"Omni 1.2 Flash",L"Omni 1.2",L"Veo 3.1",L"Veo 3.1 Fast",L"Veo 3.1 Quality",
      L"Veo 3.1 - Fast",L"Veo 3.1 - Quality",L"Veo 3.1 Lite"}) || equalAny(name, {L"Download",L"下载"})) return true;
    // The JS side additionally verifies the exact resolution/label grammar.
    for (auto *label : {L"Original size",L"原始尺寸",L"原始大小",L"原始分辨率"}) {
      auto at = name.find(label);
      if (at == wstring::npos) continue;
      const wstring rest = name.substr(0,at) + name.substr(at + wcslen(label));
      if (rest.find_first_not_of(L"0123456789kKpP()（） ") == wstring::npos) return true;
    }
  }
  return false;
}

void verifyControl(const Node &node) {
  BOOL enabled = FALSE, password = TRUE, offscreen = TRUE;
  int type = 0;
  Bstr name, aria;
  check(node.el->get_CurrentIsEnabled(&enabled), "CHANGED");
  check(node.el->get_CurrentIsPassword(&password), "CHANGED");
  check(node.el->get_CurrentIsOffscreen(&offscreen), "CHANGED");
  check(node.el->get_CurrentControlType(&type), "CHANGED");
  check(node.el->get_CurrentName(&name.p), "CHANGED");
  node.el->get_CurrentAriaRole(&aria.p);
  require(enabled && !password && !offscreen && node.type == type && node.name == name.str() &&
          node.aria == aria.str() && currentId(node.el.p) == node.id, "CHANGED");
}

// One pattern call only. If an attempted invocation fails, never repeat it
// using another pattern, simulate input, or try to select a nearby control.
void invoke(const Node &node) {
  auto e = node.el.p;
  if (node.type == UIA_RadioButtonControlTypeId || node.aria == L"radio" || node.aria == L"option") {
    auto select = pattern<IUIAutomationSelectionItemPattern>(e, UIA_SelectionItemPatternId, IID_IUIAutomationSelectionItemPattern);
    if (select) { check(select->Select(), "CONTROL"); return; }
  }
  auto press = pattern<IUIAutomationInvokePattern>(e, UIA_InvokePatternId, IID_IUIAutomationInvokePattern);
  if (press) { check(press->Invoke(), "CONTROL"); return; }
  if (node.type == UIA_ComboBoxControlTypeId || node.type == UIA_MenuItemControlTypeId ||
      node.aria == L"combobox" || node.aria == L"button" || node.aria == L"menuitem") {
    auto expand = pattern<IUIAutomationExpandCollapsePattern>(e, UIA_ExpandCollapsePatternId, IID_IUIAutomationExpandCollapsePattern);
    if (expand) {
      ExpandCollapseState state;
      check(expand->get_CurrentExpandCollapseState(&state), "CONTROL");
      if (state == ExpandCollapseState_Collapsed) { check(expand->Expand(), "CONTROL"); return; }
      if (state == ExpandCollapseState_Expanded) { check(expand->Collapse(), "CONTROL"); return; }
    }
  }
  fail("CONTROL");
}

struct Provider {
  Automation uia;
  Desktop desktop;
  Snapshot last{};
  Document edited{};
  Document commandDoc{};
  string commandInput;
  bool commandAttempted = false;
  wstring inputLabel;
  string inputId;
  wstring prompt;
  string musicSnapshot;
  Node musicToggle{};
  Document settingsDoc{};
  bool submitted = false;
  bool created = false;

  string windows() const {
    string out = "{\"windows\":[";
    bool incomplete = false;
    const auto candidates = desktop.list();
    int visited = 0;
    for (Window window : candidates) {
      if (!Desktop::possibleFlow(window)) continue;
      if (++visited > 32) { incomplete = true; break; }
      try {
        const auto doc = uia.document(window);
        if (route(doc.url)==Route::Music) continue;
        if (out.back() != '[') out += ',';
        out += "{" + window.fields() + ",\"doc\":\"" + doc.id + "\",\"url\":" + quote(doc.url) +
          ",\"front\":" + boolean(candidates.front().hwnd == window.hwnd) +
          ",\"minimized\":" + boolean(IsIconic(window.hwnd)) + "}";
      } catch (const Failure &error) {
        if (!strcmp(error.code,"PERMISSION")) throw;
        incomplete = true;
      }
    }
    return out + (incomplete ? "],\"incomplete\":true}" : "]}");
  }
  Document musicFront() const {
    const auto all = desktop.list();
    require(!all.empty() && !IsIconic(all.front().hwnd) && Desktop::possibleFlow(all.front()), "CONNECT");
    const auto doc = uia.document(all.front());
    require(route(doc.url)==Route::Music,"CONNECT");
    return doc;
  }
  Document bind(const vector<wstring> &args) const {
    Window w = desktop.match(args[0], args[1]);
    require(w.hwnd != nullptr, "CLOSED");
    require(!IsIconic(w.hwnd), "WINDOW");
    const auto doc = route(args[3])==Route::Music ? musicFront() : uia.document(w);
    require(doc.window.hwnd==w.hwnd, "CHANGED");
    require(doc.id == utf8(args[2]) && doc.url == args[3] && route(doc.url) != Route::Other, "CHANGED");
    return doc;
  }
  Snapshot capture(const vector<wstring> &args) const {
    Snapshot fresh{};
    fresh.doc = bind(args);
    fresh.capture(uia, fresh.doc.element.p, "", 0);
    require(fresh.doc.same(bind(args)), "CHANGED");
    return fresh;
  }
  void musicAction(const Snapshot &fresh, const Node &node, const wstring &verb, const wstring &text) {
    const bool button=node.type==UIA_ButtonControlTypeId || node.type==UIA_SplitButtonControlTypeId || node.aria==L"button";
    const bool item=node.type==UIA_MenuItemControlTypeId || node.aria==L"menuitem" || button;
    const auto &name=node.name;
    if (verb==L"musicDraft" || verb==L"musicSend") {
      const Node *field=nullptr;
      for (auto &entry:fresh.nodes) {
        const Node &n=entry.second;
        if ((n.type==UIA_EditControlTypeId || n.aria==L"textbox") && musicField(n.name)) {
          require(!field && n.enabled,"INPUT");
          field=&n;
        }
      }
      wstring current;
      require(field && !text.empty() && text.size()<=4000 && promptValue(field->el.p,current),"INPUT");
      verifyControl(*field);
      if (verb==L"musicDraft") {
        require(field==&node && current.empty() && inputId.empty(),"DRAFT");
        auto value=pattern<IUIAutomationValuePattern>(node.el.p,UIA_ValuePatternId,IID_IUIAutomationValuePattern);
        BOOL readOnly=TRUE;
        require(value && SUCCEEDED(value->get_CurrentIsReadOnly(&readOnly)) && !readOnly,"INPUT");
        Bstr entry;
        entry.p=SysAllocStringLen(text.data(),UINT(text.size()));
        require(entry.p!=nullptr,"INPUT");
        inputId=node.id;
        check(value->SetValue(entry.p),"INPUT");
        return;
      }
      auto parent=fresh.nodes.find(field->parent);
      bool sibling=field->parent==node.parent;
      if (!sibling && parent!=fresh.nodes.end() && !node.parent.empty() && parent->second.parent==node.parent) {
        const auto &wrapper=parent->second;
        sibling=(wrapper.type==UIA_GroupControlTypeId || wrapper.aria==L"group") &&
          std::count_if(fresh.nodes.begin(),fresh.nodes.end(),[&](auto &entry){return entry.second.parent==field->parent;})==1;
      }
      require(!submitted && inputId.empty() && current==text && button && !field->parent.empty() &&
              sibling && equalAny(name,{L"Send message",L"发送消息",L"傳送訊息"}),"INPUT");
      verifyControl(node);
      submitted=true;
      try {invoke(node);} catch (...) {fail("UNCERTAIN");}
      return;
    }
    require(text.empty(),"INPUT");
    if (verb==L"musicClose" && musicSettings(name) && (node.type==UIA_MenuControlTypeId || node.aria==L"menu")) {
      require(musicToggle.el && settingsDoc.same(fresh.doc),"MENU");
      auto toggle=pattern<IUIAutomationExpandCollapsePattern>(musicToggle.el.p,UIA_ExpandCollapsePatternId,IID_IUIAutomationExpandCollapsePattern);
      if (!toggle) {
        verifyControl(musicToggle);
        invoke(musicToggle);
        return;
      }
      ExpandCollapseState state;
      require(SUCCEEDED(toggle->get_CurrentExpandCollapseState(&state)) && state==ExpandCollapseState_Expanded,"MENU");
      check(toggle->Collapse(),"MENU");
      return;
    }
    require((verb==L"musicExpand" && item && equalAny(name,{L"Download",L"下载"})) ||
            (verb==L"musicPress" && ((button && (musicSettings(name) || songOptions(name) ||
              equalAny(name,{L"Producer settings",L"制作人设置",L"製作人設定",L"Close",L"关闭",L"關閉"}))) ||
              (item && name==L"MP3"))),"CONTROL");
    verifyControl(node);
    if (musicSettings(name)) { musicToggle=node; settingsDoc=fresh.doc; }
    invoke(node);
  }
  void action(const vector<wstring> &args) {
    const string id = utf8(args[4]);
    const auto &verb = args[5], &text = args[6];
    const auto prior = std::exchange(last, Snapshot{});
    require(prior.nodes.count(id) && prior.nodes.at(id).enabled, "CONTROL");
    require(verb == L"set" || verb==L"musicDraft" || verb==L"musicSend" || text.empty(), "INPUT");
    // Re-resolve within this document, compare the prior role, name and
    // parent, and confirm the selected document again before interacting.
    const auto fresh = capture(args);
    require(prior.doc.same(fresh.doc) && fresh.nodes.count(id), "CHANGED");
    const auto &node = fresh.nodes.at(id);
    require(node.same(prior.nodes.at(id)) && node.enabled, "CHANGED");
    const auto scope = route(fresh.doc.url);
    if (scope==Route::Music) {
      // Decisions apply to this exact tree, including the current draft and
      // profile. Reject changes while waiting for a user or a native dialog.
      require(std::exchange(musicSnapshot,string{})==fresh.json(),"CHANGED");
      musicAction(fresh,node,verb,text);
      return;
    }
    if (verb == L"removeCommand") {
      require(scope == Route::Project && inputId.empty() && equalAny(node.name,{L"Remove command",L"移除指令",L"移除命令",L"删除命令",L"删除指令"}) &&
              (node.type == UIA_ButtonControlTypeId || node.aria == L"button"), "CONTROL");
      int found = 0;
      for (const auto &pair : fresh.nodes) {
        const auto &box = pair.second;
        if (box.chat() || equalAny(box.name,{L"Clear prompt",L"清空提示词",L"清除提示词",L"清除提示"}) || (generateButton(box.name) && box.enabled)) fail("DRAFT");
        if (!box.prompt()) continue;
        wstring current;
        require(directLabel(box.name) && promptValue(box.el.p,current) &&
                current.find_first_not_of(L"\r\n\u200b\ufeff") == wstring::npos, "DRAFT");
        ++found;
      }
      require(found == 1, "CONTROL");
      verifyControl(node);
      invoke(node);
      return;
    }
    // A chat is never a generation prompt. Only open the slash picker and
    // undo our own single slash if Chrome did not expose the command list.
    if (verb == L"commands" || verb == L"resetCommands") {
      const bool opening = verb == L"commands";
      require(scope == Route::Project && node.chat() && inputId.empty(), "CONTROL");
      if (opening) require(commandInput.empty() && !commandAttempted, "CHANGED");
      else require(commandDoc.same(fresh.doc) && commandInput == id, "CHANGED");
      auto value = pattern<IUIAutomationValuePattern>(node.el.p, UIA_ValuePatternId, IID_IUIAutomationValuePattern);
      BOOL readOnly = TRUE;
      wstring previous;
      require(value && SUCCEEDED(value->get_CurrentIsReadOnly(&readOnly)) && !readOnly &&
              promptValue(node.el.p, previous) &&
              (opening ? previous.find_first_not_of(L"\r\n\u200b\ufeff") == wstring::npos : previous == L"/"), "DRAFT");
      verifyControl(node);
      Bstr entry;
      entry.p = SysAllocString(opening ? L"/" : L"");
      require(entry.p != nullptr, "CONTROL");
      check(value->SetValue(entry.p), "CONTROL");
      commandInput = opening ? id : "";
      commandDoc = fresh.doc;
      return;
    }
    if (verb == L"chooseCommand") {
      require(scope == Route::Project && !commandAttempted && commandDoc.same(fresh.doc) && fresh.nodes.count(commandInput) &&
              fresh.nodes.count(node.parent) && equalAny(fresh.nodes.at(node.parent).name,{L"Commands",L"指令",L"命令"}) &&
              (node.type == UIA_ListItemControlTypeId || node.aria == L"option") &&
              equalAny(node.name, {L"/image Generate an image directly", L"/video Generate a video directly",
                L"/image 直接生成图片",L"/image 直接生成图像",L"/image 直接生成一张图片",L"/image 直接生成一张图像",L"/video 直接生成视频",L"/video 直接生成一段视频"}), "CONTROL");
      const auto &box = fresh.nodes.at(commandInput);
      wstring current;
      require(box.chat() && promptValue(box.el.p,current) && current == L"/", "CHANGED");
      verifyControl(node);
      // Chrome may expose SelectionItem on an option but only highlight it.
      // Activate the verified command once. Keep the input binding solely
      // to allow undoing our slash if the direct editor never appears.
      commandAttempted = true;
      auto press = pattern<IUIAutomationInvokePattern>(node.el.p, UIA_InvokePatternId, IID_IUIAutomationInvokePattern);
      if (press) { check(press->Invoke(), "CONTROL"); return; }
      auto legacy = pattern<IUIAutomationLegacyIAccessiblePattern>(node.el.p,
        UIA_LegacyIAccessiblePatternId, IID_IUIAutomationLegacyIAccessiblePattern);
      require(bool(legacy), "CONTROL");
      check(legacy->DoDefaultAction(), "CONTROL");
      return;
    }
    if (verb == L"set") {
      require(scope == Route::Project && node.prompt() && inputId.empty() && !text.empty() && text.size() <= 5000, "INPUT");
      auto value = pattern<IUIAutomationValuePattern>(node.el.p, UIA_ValuePatternId, IID_IUIAutomationValuePattern);
      BOOL readOnly = TRUE;
      wstring previous;
      require(value && SUCCEEDED(value->get_CurrentIsReadOnly(&readOnly)) && !readOnly &&
              promptValue(node.el.p, previous) && previous.find_first_not_of(L" \r\n\t\u200b\ufeff") == wstring::npos, "INPUT");
      verifyControl(node);
      Bstr entry;
      entry.p = SysAllocStringLen(text.data(), UINT(text.size()));
      require(entry.p != nullptr, "INPUT");
      check(value->SetValue(entry.p), "INPUT");
      edited = fresh.doc;
      inputId = node.id;
      inputLabel = node.name;
      prompt = text;
      return;
    }
    if (verb == L"menu") {
      require(scope == Route::Project && !node.name.empty() &&
              (node.type == UIA_GroupControlTypeId || node.type == UIA_PaneControlTypeId ||
               node.type == UIA_CustomControlTypeId || node.type == UIA_ListItemControlTypeId ||
               node.aria == L"group"), "ITEM");
      Com<IUIAutomationElement3> tile;
      check(node.el->QueryInterface(IID_IUIAutomationElement3, tile.out()), "CONTROL");
      verifyControl(node);
      check(tile->ShowContextMenu(), "CONTROL");
      return;
    }
    require(verb == L"press" && permittedPress(node, scope), "CONTROL");
    if (createButton(node.name)) {
      require(!created, "CHANGED");
      created = true;
    }
    const bool submit = generateButton(node.name);
    if (submit) {
      wstring value;
      require(!submitted && !inputId.empty() && edited.same(fresh.doc) && fresh.nodes.count(inputId), "INPUT");
      const auto &editor = fresh.nodes.at(inputId);
      require(editor.prompt() && editor.name == inputLabel && promptValue(editor.el.p, value) && value == prompt, "INPUT");
      submitted = true;
    }
    verifyControl(node);
    try { invoke(node); }
    catch (...) {
      if (submit) fail("UNCERTAIN");
      throw;
    }
  }
  string request(const string &name, const vector<wstring> &args) {
    const auto n = args.size();
    if (name == "support" && n == 0) {
      return string("{\"mac\":\"") + (desktop.chrome.empty() ? "chrome" : "ready") +
        "\",\"downloads\":" + quote(folder(FOLDERID_Downloads)) + "}";
    }
    if (name == "musicFront" && n == 0) {
      const auto doc=musicFront();
      return "{" + doc.window.fields() + ",\"doc\":\"" + doc.id + "\",\"url\":" + quote(doc.url) + "}";
    }
    if (name == "windows" && n == 0) return windows();
    if (name == "open" && n == 1) return desktop.open(args.front());
    if (name == "exists" && n == 2) {
      return string("{\"exists\":") + boolean(desktop.match(args[0],args[1]).hwnd != nullptr) + "}";
    }
    if (name == "show" && (n == 2 || n == 3)) {
      const Window window = desktop.match(args[0],args[1]);
      require(window.hwnd, "WINDOW");
      // The server marks only a newly opened user-selected window as
      // "opened". It can be shown during sign-in without reading its page.
      if (n < 3 || args[2] != L"opened") uia.document(window);
      if (IsIconic(window.hwnd)) ShowWindowAsync(window.hwnd, SW_RESTORE);
      const bool shown = GetForegroundWindow() == window.hwnd || SetForegroundWindow(window.hwnd);
      return string("{\"shown\":") + boolean(shown) + "}";
    }
    if (name == "snapshot" && n == 4) {
      last = Snapshot{};
      auto fresh = capture(args);
      auto result = fresh.json();
      musicSnapshot = route(fresh.doc.url)==Route::Music ? result : string{};
      last = std::move(fresh);
      return result;
    }
    if (name == "action" && n == 7) {
      action(args);
      return "{\"ok\":true}";
    }
    fail("INPUT");
  }
};
string dispatch(Provider &provider, const string &line) {
  const size_t end = line.find('\t');
  const auto command = line.substr(0, end);
  vector<wstring> args;
  size_t i = end;
  while (i != string::npos) {
    require(args.size() < 7, "INPUT");
    size_t next = line.find('\t', i+1);
    args.push_back(decode(line.substr(i+1, next-i-1)));
    i = next;
  }
  return provider.request(command, args);
}
void reply(const string &json) {
  std::fwrite(json.data(), 1, json.size(), stdout);
  std::fputc('\n', stdout);
  std::fflush(stdout);
}
} // namespace

int main(int argc, char **argv) {
  const bool probe = argc == 2 && !strcmp(argv[1],"--self-test");
  const bool pick = argc == 2 && !strcmp(argv[1],"--pick-downloads");
  if (!probe && !pick && (argc != 2 || strcmp(argv[1],"--stdio"))) return 2;
  try {
    Apartment apartment(pick ? COINIT_APARTMENTTHREADED : COINIT_MULTITHREADED);
    if (pick) {
      reply(chooseDownloads());
      return 0;
    }
    if (probe) {
      Automation automation;
      reply("{\"ok\":true}");
      return 0;
    }
    Provider provider;
    char line[65540];
    while (std::fgets(line, sizeof(line), stdin)) {
      string message(line);
      if (message.empty() || message.back() != '\n') return 2;
      message.pop_back();
      if (!message.empty() && message.back() == '\r') message.pop_back();
      try { reply(dispatch(provider,message)); }
      catch (const Failure &error) { reply(string("{\"error\":\"") + error.code + "\"}"); }
      catch (...) { reply("{\"error\":\"PAGE\"}"); }
    }
    return 0;
  } catch (...) {
    reply("{\"error\":\"PAGE\"}");
    return 1;
  }
}
