import assert from "node:assert/strict";
import {createMusicMac, musicSession} from "../src/engines/flow-music-mac.mjs";

// The simulated page is pure JS. Tests never launch osascript or a browser.
const origin = "https://www.flowmusic.app/";
const url = origin + "session/12345678-1234-1234-1234-123456789abc";
const ref = {pid:321, window:"win", doc:"doc", url};
const identity = {ref, profile:"Artist77", model:"Lyria 4"};
const draft = {...identity, op:"draft", prompt:"Soft piano, no vocals."};
function fixture() {
  let id = 0;
  const make = (role, label, options={}) =>
    ({AXRole:role, name:label, AXEnabled:true, children:[], key:String(++id), ...options});
  const menu = make("AXButton", "Settings menu");
  const producer = make("AXPopUpButton", "Producer settings");
  const link = make("AXLink", "个人资料", {url:origin+identity.profile});
  const grant = make("AXButton", "Grant access");
  const send = make("AXButton", "Send message", {AXEnabled:false});
  const input = make("AXTextArea", "Chat message", {AXValue:""});
  const add = make("AXPopUpButton", "Add audio or image", {AXExpanded:false});
  const voice = make("AXButton", "Voice mode");
  const composer = make("AXGroup", "", {children:[input, add, voice, send]});
  const shell = make("AXGroup", "", {children:[composer]});
  const close = make("AXButton", "Close");
  const done = make("AXButton", "Done");
  const model = make("AXComboBox", "音乐模型，Lyria 4");
  const dialog = make("AXGroup", "Producer settings", {
    AXSubrole:"AXApplicationDialog", children:[close, done, model],
  });
  const account = make("AXMenu", "Settings menu", {children:[
    make("AXLink", "avatar Artist77 MEMBER"),
    make("AXLink", "12,345 credits"), make("AXMenuItem", "12345 credits"),
  ]});
  const embedded = make("AXWebArea", "Private iframe");
  const page = [grant, link, menu, producer, shell, embedded,
    make("AXLink", "7 credits"), make("AXStaticText", "123 credits")];
  const doc = make("AXWebArea", "Google Flow Music", {url, children:page});
  const events = [];
  const state = {ref:{...ref}, doc, page, menu, producer, account, link, input, send, model, grant, dialog, events,
    make, composer, add, voice, shell};
  const ui = {
    front:() => ({doc, ref:{...state.ref}}),
    name:e => e.name, key:e => e.key, href:e => e.url,
    attr:(e,k) => e[k] ?? null,
    children:e => {
      assert.notEqual(e, embedded);
      return e.children;
    },
    pause:() => {},
    beforeDownload:() => state.arm ? state.arm() : true,
    expand:e => state.expand(e),
    press:e => {
      if (state.pressTrack) return state.pressTrack(e);
      if (e === state.send) {
        events.push(e.name);
        assert.equal(state.approved, true);
        return state.onSend ? state.onSend() : true;
      }
      if (![producer, menu, close].includes(e)) assert.fail("Forbidden press: " + e.name);
      events.push(e.name);
      if (e === producer) doc.children = [dialog];
      if (e === menu) doc.children = doc.children === page ? [account] : page;
      if (e === close) doc.children = page;
      state.onPress?.(e);
      return true;
    },
    cancelMenu:e => {
      assert.equal(e, account);
      events.push("cancel menu");
      if (state.cannotCancel) return false;
      doc.children = page;
      state.onCancel?.();
      return true;
    },
    setDraft:(e, value) => {
      assert.equal(e, state.input);
      events.push("draft");
      state.input.AXValue = value;
      state.send.AXEnabled = true;
      state.onWrite?.();
      return true;
    }
  };
  const execute = q => {
    state.onExecute?.(q);
    return musicSession(q, ui);
  };
  const request = createMusicMac({platform:"darwin", execute});
  return {...state, state, request, execute};
}

const songId = "bd3b2fb0-a351-431e-8173-83e4f775ab4a";
function conversation(prompt = draft.prompt) {
  const st = fixture();
  const {make, state, page, producer, events, doc} = st;
  const text = value => make("AXStaticText", "", {AXValue:value});
  const group = (...children) => make("AXGroup", "", {children});
  const button = name => make("AXButton", name);
  const popup = name => make("AXPopUpButton", name, {AXExpanded:false});
  const user = value => group(text(value), group(button("Copy message"), popup("More actions")));
  const actions = () => group(button("React"), button("Reply to message"));
  const note = value => group(text(value), actions(), popup("More actions"));
  const message = user(prompt);
  const link = make("AXLink", "Paper Boat", {url:origin + "song/" + songId});
  const duration = text("0:53 • Warm modern classical");
  const trigger = popup("More options for Paper Boat");
  const play = button("Play Paper Boat");
  play.children = [group(make("AXCheckBox", "Pause Paper Boat"), link, duration,
    button("Remix Paper Boat"), make("AXCheckBox", "Like Paper Boat"), trigger)];
  const card = group(play, actions());
  card.AXDOMIdentifier = "song-" + songId;
  const reply = group(note("Here you go"), card, note("Enjoy the music"));
  const footer = text("Producer is AI and can make mistakes.");
  const thread = group(message, reply);
  const libraryCard = structuredClone(card);
  page.splice(page.indexOf(producer) + 1, 0, thread, footer, button(""));
  page.push(libraryCard);
  const repeat = button("Make another with your last prompt");
  function emptyWithRepeat() {
    st.composer.children[3] = repeat;
    state.onWrite = () => { st.composer.children[3] = st.send; };
  }
  function prepareMenu() {
    const item = name => make("AXMenuItem", name, {children:[text(name)]});
    const expand = item("Download");
    expand.AXExpanded = false;
    const mp3 = item("MP3");
    const wav = item("WAV");
    const submenu = make("AXMenu", "Download", {children:[mp3, wav]});
    const root = make("AXMenu", trigger.name, {children:[item("Share"), item("Remix"), expand]});
    state.pressTrack = e => {
      events.push(e.name || e.children[0]?.AXValue);
      if (e === trigger) { doc.children = [root]; state.onOpen?.(); return true; }
      if (e === mp3) return state.onMP3 ? state.onMP3() : true;
      assert.fail("Pressed an unrelated menu or library control");
    };
    state.expand = e => {
      assert.equal(e, expand);
      events.push("Expand Download");
      expand.AXExpanded = true;
      root.children.push(submenu);
      state.onExpand?.();
      return true;
    };
    return {mp3, wav, expand, root, submenu};
  }
  return {...st, button, group, text, message, user, reply, card, play, linkSong:link, trigger, duration,
    footer, thread, libraryCard, emptyWithRepeat, repeat, prepareMenu};
}

export {origin, url, ref, identity, draft, fixture, songId, conversation};
