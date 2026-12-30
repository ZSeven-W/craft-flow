// A service owns at most one live check per channel. There is deliberately
// no submit callback here. Only an explicitly handed-off receipt can run.
// Durable receipts remain the manual fallback after a host restart.
export function resultMonitor({now=Date.now, schedule=setTimeout, cancel=clearTimeout}={}) {
  let active;
  function start({projectId,id,expires,interval,step}) {
    if (active || !projectId || !id || !Number.isSafeInteger(expires) || now()>=expires) return false;
    const job={projectId,id,expires};
    active=job;
    const current=()=>active===job && !job.stopping && now()<expires;
    const finish=()=>{if(active===job)active=undefined;};
    function queue() {
      if(!current() || now()+interval>=expires){finish();return;}
      job.timer=schedule(tick,interval);
      job.timer?.unref?.();
    }
    async function tick() {
      if(!current()){finish();return;}
      job.running=Promise.resolve().then(()=>current() && step(current));
      try {
        if(await job.running===true)queue();
        else finish();
      } catch { finish(); } // A failed import must never start another download.
    }
    queue();
    return current();
  }
  async function take(projectId,id) {
    const job=active;
    if(!job || job.projectId!==projectId || (id!==undefined && job.id!==id))return false;
    job.stopping=true;
    cancel(job.timer);
    // If a download was already clicked, allow the one import to finish.
    if(job.running)await job.running.catch(()=>{});
    if(active===job)active=undefined;
    return true;
  }
  function until(projectId,id) {
    return active && active.projectId===projectId && active.id===id && !active.stopping ? active.expires : undefined;
  }
  return {start,take,until,busy:()=>Boolean(active)};
}

export function trackOriginal(monitor,flow,{projectId,linkId,mode,expires},save) {
  const target={projectId,linkId,mode,expires};
  let busy=0;
  return monitor.start({projectId,id:linkId,expires,interval:6000,async step(current){
    let state;
    try {
      state=await flow.request({...target,action:"macTrack"});
    } catch(error) {
      return error.code==="FLOW_TRACK_BUSY" && ++busy<=12;
    }
    busy=0;
    if(!current() || !state?.tracking || state.linkId!==linkId || state.mode!==mode ||
       state.expires!==expires)return false;
    if(state.stage!=="ready")return ["waiting","queued","rendering"].includes(state.stage);
    await flow.request({...target,action:"macImport"},{save});
    return false;
  }});
}

export function trackMusic(monitor,music,{projectId,pendingId},expires,onNeedsChoice) {
  return monitor.start({projectId,id:pendingId,expires,interval:15000,async step(){
    const result=await music({projectId,pendingId,action:"collect"});
    if (result.pending===true && result.pendingId===pendingId && result.needsChoice===true &&
        Array.isArray(result.candidates) && result.candidates.length>=2) {
      onNeedsChoice?.(result);
      return false;
    }
    return result.pending===true && result.pendingId===pendingId &&
      result.retryable===true && !result.downloadAttempted;
  }});
}
