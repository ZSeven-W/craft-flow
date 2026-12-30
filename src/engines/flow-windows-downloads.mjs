import {accessSync,constants,lstatSync,readFileSync,realpathSync,rmSync} from "node:fs";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {join,win32,posix} from "node:path";
import {pickWindowsDownloads} from "./flow-windows-client.mjs";
import {pickLinuxDownloads} from "./flow-linux-client.mjs";

const folderError=()=>Object.assign(new Error("无法使用该下载文件夹。请重新选择浏览器下载到的本地文件夹，或恢复默认位置。"),{downloadFolderUnavailable:true});
// Probe metadata only. The filename watcher is armed separately for a single download.
export function checkDownloadFolder(dir) {
  try {
    if (!lstatSync(dir).isDirectory()) throw folderError();
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
    return dir;
  } catch { throw folderError(); }
}
const validWindows=value=>typeof value==="string" && /^[A-Z]:\\[^\\]/i.test(value) &&
  !/[\x00-\x1f:*?"<>|/]/.test(value.slice(2)) && win32.normalize(value)===value &&
  !value.endsWith("\\") && value.length<=32767;
async function pickMacDownloads(signal) {
  const {stdout}=await promisify(execFile)("/usr/bin/osascript",["-e",`try
    set chosenFolder to choose folder with prompt "Craft Flow · 选择浏览器下载文件夹 / Choose browser downloads folder"
    return POSIX path of chosenFolder
  on error number -128
    return ""
  end try`],{signal,timeout:120000});
  return stdout==="\n" ? null : stdout.replace(/\/\n$/,"");
}
const validMac=dir=>typeof dir==="string" && dir.startsWith("/") && !dir.endsWith("/") &&
  !/[\x00-\x1f\x7f]/.test(dir) && posix.normalize(dir)===dir && dir.length<=4096;
export function macDownloads(dataDir,write,options={}){
  return folderPreference(dataDir,write,"mac",posix,validMac,{
    pick:pickMacDownloads,check:dir=>lstatSync(dir).isDirectory() && realpathSync.native(dir)===dir,...options
  });
}
export function windowsDownloads(dataDir,write,options={}){
  return folderPreference(dataDir,write,"windows",win32,validWindows,{
    pick:pickWindowsDownloads,
    check:dir=>lstatSync(dir).isDirectory() && realpathSync.native(dir).toLowerCase()===dir.toLowerCase(),
    ...options
  });
}
export function linuxDownloads(dataDir,write,options={}){
  return folderPreference(dataDir,write,"linux",posix,validMac,{
    pick:pickLinuxDownloads,
    check:dir=>lstatSync(dir).isDirectory() && realpathSync.native(dir)===dir,
    ...options
  });
}

// Only a native user selection can set this preference. Never enumerate the
// directory. If a chosen drive disappears, do not switch to another folder.
function folderPreference(dataDir,write,platform,paths,validDownloads,{pick,check}){
  const file=join(dataDir,"flow-"+platform+"-downloads.json");
  let choosing=false;
  function read(){
    let info;
    try{info=lstatSync(file);}catch(e){if(e.code==="ENOENT")return null;throw folderError();}
    if(!info.isFile() || info.size>128*1024)throw folderError();
    const {directory}=JSON.parse(readFileSync(file,"utf8"));
    if(!validDownloads(directory))throw folderError();
    return directory;
  }
  function label(){
    try{
      const dir=resolve();
      if (!dir) return {custom:false};
      const name=paths.basename(dir);
      return platform==="windows" ? {custom:true,name,drive:dir.slice(0,2).toUpperCase()} : {custom:true,name};
    }catch{return {custom:true,invalid:true};}
  }
  function resolve(){
    try{
      const dir=read();
      if(dir && !check(dir))throw folderError();
      return dir;
    }catch{throw folderError();}
  }
  async function change(action,signal){
    if(choosing)throw new Error("请先完成当前文件夹选择。");
    choosing=true;
    try{
      signal?.throwIfAborted();
      if(action===platform+"ResetDownloads"){
        rmSync(file,{force:true});
      }else if(action===platform+"PickDownloads"){
        const directory=await pick(signal);
        signal?.throwIfAborted();
        if(directory!==null){
          if(!validDownloads(directory) || !check(directory))throw folderError();
          write(file,{directory},0o600);
        }
      }else throw folderError();
      return label();
    }catch(err){
      signal?.throwIfAborted();
      if(err?.downloadPickerMissing)throw err;
      throw folderError();
    }finally{choosing=false;}
  }
  return {resolve,label,change};
}
