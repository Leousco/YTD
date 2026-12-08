import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {AudioLines, Video, ClipboardPaste, Plus, X, FolderOpen, ChevronDown, ChevronUp, Search, Trash2, ExternalLink, Copy, Play, Download as DownloadIcon} from 'lucide-react'
import {Toaster, toast} from './toast'
import './extras.css'

type Info={url:string;title?:string;duration?:number;size?:number;error?:string;hevc_est?:boolean;flat?:boolean}
type FileState={url:string;title:string;duration?:number;size?:number;status:string}
type QueueItem={id:string;n:number;fmt:string;q:string}
type Failure={url:string;title:string;reason:string}
type Done={id:string;status:string;ok:number;fail:number;n:number;failures:Failure[];cancelled?:number}
type Progress={status:string;percent:number;downloaded:number;total:number;remaining:number;speed:number;eta?:number;files:FileState[];last_path?:string;finished?:boolean;job_id?:string;queue?:QueueItem[];done?:Done|null;ok?:number;fail?:number;n?:number;cancelled?:number;failures?:Failure[]}
type Report={id:string;status:string;ok:number;n:number;fail:number;failures:Failure[];kind:'failed'|'skipped';skippedUrls?:string[];skippedTitles?:Record<string,string>}
type LiveReport={id:string;fail:number;failures:Failure[]}
type Entry={title:string;url:string;format:string;quality:string;path:string;size:number;time:string;exists:boolean}
type ScanResult={title:string;total:number;items:{url:string;title:string;duration?:number}[]}
type DupItem={url:string;status:string;title:string;time:string;format:string}
const BATCH_LIMIT=100
const api=async(path:string,init?:RequestInit)=>{const r=await fetch(path,{...init,headers:{'Content-Type':'application/json',...(init?.headers||{})}});if(!r.ok){let detail='Request failed';try{detail=(await r.json()).detail||detail}catch{}throw new Error(detail)}return r.json()}
const readClipboard=async():Promise<string|null>=>{try{const d=await api('/api/clipboard');return typeof d.text==='string'?d.text:''}catch{return null}}
const duration=(s?:number)=>{if(!s)return '—';const h=Math.floor(s/3600),m=Math.floor(s%3600/60),sec=Math.floor(s%60);return h?`${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`:`${m}:${String(sec).padStart(2,'0')}`}
const bytes=(n?:number)=>{if(!n)return '—';let x=n;for(const u of ['B','KB','MB','GB']){if(x<1024||u==='GB')return `${u==='B'?x.toFixed(0):x.toFixed(1)} ${u}`;x/=1024}return '—'}
const dayLabel=(value:string)=>{const d=new Date(value),today=new Date();const date=new Date(d.getFullYear(),d.getMonth(),d.getDate()),now=new Date(today.getFullYear(),today.getMonth(),today.getDate()),diff=(now.getTime()-date.getTime())/86400000;return diff===0?'Today':diff===1?'Yesterday':d.toLocaleDateString([], {weekday:'short',month:'short',day:'2-digit',year:'numeric'})}
const urlsFrom=(s:string)=>[...new Set((s.match(/https?:\/\/[^\s<>"']+/g)||[]).map(x=>x.replace(/[).,;\]}'"]+$/,'')))].slice(0,BATCH_LIMIT)
const isPlaylist=(url:string)=>{try{const u=new URL(url),host=u.hostname.replace(/^www\./,'');return (host==='youtube.com'||host==='m.youtube.com'||host==='music.youtube.com'||host==='youtu.be')&&u.searchParams.has('list')&&!u.searchParams.has('v')}catch{return false}}
const qualityOptions={MP4:['Best available','1080p','720p','480p','360p'],MP3:['M4A · Original','128 kbps','192 kbps','256 kbps','320 kbps']}
const defaults={folder:'',format:'MP3',hevc:false,quality_MP3:'128 kbps',quality_MP4:'Best available'}
const fmtDate=(iso:string)=>{if(!iso)return '';try{return new Date(iso).toLocaleDateString([],{month:'short',day:'numeric',year:'numeric'})}catch{return iso}}
function FailureList({failures,onCopy}:{failures:Failure[];onCopy:(url:string)=>void}){
 return <div className="report-list">{failures.map((f,i)=><div className="report-row" key={`${f.url}-${i}`}><div className="report-file"><span className="report-file-title" title={f.title}>{f.title}</span><span className="report-reason">{f.reason}</span></div><button className="icon quiet report-copy" aria-label={`Copy link for ${f.title}`} title="Copy link" onClick={()=>onCopy(f.url)}><Copy size={14}/></button></div>)}</div>
}
export default function App(){
 const [tab,setTab]=useState<'Download'|'History'>('Download'),[format,setFormat]=useState('MP3'),[quality,setQuality]=useState('128 kbps'),[settings,setSettings]=useState<any>(defaults),[text,setText]=useState(''),[staged,setStaged]=useState<string[]>([]),[infos,setInfos]=useState<Record<string,Info>>({}),[flat,setFlat]=useState<string[]>([]),[scanning,setScanning]=useState(0),[estimating,setEstimating]=useState(false),[open,setOpen]=useState(false),[progress,setProgress]=useState<Progress>({status:'Ready',percent:0,downloaded:0,total:0,remaining:0,speed:0,files:[]}),[history,setHistory]=useState<Entry[]>([]),[query,setQuery]=useState(''),[reports,setReports]=useState<Report[]>([]),[hiddenLive,setHiddenLive]=useState<string|null>(null),[dupMap,setDupMap]=useState<Record<string,DupItem>>({})
 const lastClipboard=useRef(''),scanningRef=useRef<Set<string>>(new Set()),scanGen=useRef(0)
 const field=useMemo(()=>urlsFrom(text).filter(u=>!isPlaylist(u)),[text]), urls=useMemo(()=>[...new Set([...staged,...field])].slice(0,BATCH_LIMIT),[staged,field]), accent=format==='MP3'?'#f97316':'#7547ff', running=progress.finished===false
 const refreshHistory=useCallback(async(q='')=>{try{setHistory((await api(`/api/history?q=${encodeURIComponent(q)}`)).items)}catch(e){toast.error(e instanceof Error?e.message:'Could not load history')}},[])
 const save=async(next:any)=>{const s={...settings,...next,format,hevc:format==='MP4'&&Boolean(next.hevc??settings.hevc),[`quality_${format}`]:quality};setSettings(s);try{await api('/api/settings',{method:'PUT',body:JSON.stringify({settings:s})})}catch(e){toast.error(e instanceof Error?e.message:'Could not save settings')}}
 const changeFormat=(f:string)=>{const s={...settings,format:f};setSettings(s);setFormat(f);setQuality(s[`quality_${f}`]|| (f==='MP3'?'128 kbps':'Best available'));api('/api/settings',{method:'PUT',body:JSON.stringify({settings:s})}).catch(e=>toast.error(e instanceof Error?e.message:'Could not save settings'))}
 const scan=async(url:string)=>{
  if(scanningRef.current.has(url))return
  const gen=scanGen.current
  scanningRef.current.add(url);setScanning(n=>n+1)
  const loading=toast.loading('Scanning playlist…')
  try{
   const data=await api('/api/expand',{method:'POST',body:JSON.stringify({url})}) as ScanResult
   if(gen!==scanGen.current)return
   const tracks=(data.items||[]).slice(0,BATCH_LIMIT)
   if(!tracks.length)throw new Error('Playlist is empty or unavailable')
   const seeded:Record<string,Info>={}
   tracks.forEach(t=>{seeded[t.url]={url:t.url,title:t.title,duration:t.duration,flat:true}})
   setInfos(old=>({...old,...seeded}))
   setFlat(old=>[...new Set([...old,...tracks.map(t=>t.url)])])
   setStaged(old=>[...new Set([...old,...tracks.map(t=>t.url)])].slice(0,BATCH_LIMIT))
   setOpen(true)
   if(data.total>BATCH_LIMIT)toast.info(`Playlist has ${data.total} tracks. Only the first ${BATCH_LIMIT} were added.`)
   toast.success(`Added ${tracks.length} tracks from ${data.title}`)
  }catch(e){if(gen===scanGen.current)toast.error(e instanceof Error?e.message:'Could not scan playlist')}
  finally{toast.dismiss(loading);if(gen===scanGen.current){setScanning(n=>n-1);scanningRef.current.delete(url)}}
 }
 const ingest=(value:string)=>{
  lastClipboard.current=value.trim()
  const lists=urlsFrom(value).filter(isPlaylist)
  if(!lists.length){setText(value);return}
  let cleaned=value
  lists.forEach(u=>{cleaned=cleaned.replace(u,'')})
  setText(cleaned.trim())
  lists.forEach(u=>{void scan(u)})
 }
 const paste=async()=>{const c=await readClipboard();if(c===null)toast.error('Could not read the clipboard');else ingest(c)}
 const add=()=>{if(!field.length||scanning>0)return;const fresh=field.filter(x=>!staged.includes(x));if(!fresh.length){toast.info('That link is already in the batch');return}setStaged([...staged,...fresh].slice(0,BATCH_LIMIT));setText('')}
 const clear=async()=>{scanGen.current+=1;scanningRef.current.clear();setScanning(0);setStaged([]);setText('');setInfos({});setFlat([]);setOpen(false);setReports([]);setDupMap({});try{const r=await api('/api/reset-status',{method:'POST',body:'{}'});if(r.reset)setProgress(old=>({status:'Ready',percent:0,downloaded:0,total:0,remaining:0,speed:0,files:[],finished:true,queue:old.queue}));else toast.info('Download in progress. Status kept.')}catch(e){toast.error(e instanceof Error?e.message:'Could not reset the status')}}

 const download=async(force=false,overrideUrls?:string[])=>{
  const targetUrls=overrideUrls||urls
  const titles:Record<string,string>={}
  targetUrls.forEach(u=>{const t=infos[u]?.title;if(t)titles[u]=t})
  try{
   const d=await api('/api/download',{method:'POST',body:JSON.stringify({urls:targetUrls,format,quality,folder:settings.folder||`${location.pathname}`,hevc:format==='MP4'&&settings.hevc,force,titles})})
   // Single-link: server asks us to confirm.
   if(d.ask){
    const {title,time,format:fmt}=d.ask
    const dateStr=fmtDate(time)
    const again=await toast.confirm(`This media was downloaded before (${dateStr}, ${fmt}). Download again?`,'Download again','Cancel')
    if(again)await download(true,targetUrls)
    // On cancel, keep links staged, do nothing else.
    return
   }
   // Server started something (or skipped all).
   await save({})
   if(!overrideUrls){setStaged([]);setText('');setInfos({});setFlat([]);setDupMap({})}
   const skipped:(typeof d.skipped) = d.skipped||[]
   if(skipped.length){
    const skippedFailures:Failure[]=skipped.map((s:any)=>({url:s.url,title:s.title||s.url,reason:s.reason}))
    const skippedUrls=skipped.map((s:any)=>s.url)
    const skippedTitles:Record<string,string>={}
    skipped.forEach((s:any)=>{if(s.title)skippedTitles[s.url]=s.title})
    const reportId=`skip-${Date.now()}`
    const skipReport:Report={id:reportId,status:'skipped',ok:0,n:skipped.length,fail:0,failures:skippedFailures,kind:'skipped' as const,skippedUrls,skippedTitles}
    setReports(old=>[skipReport,...old].slice(0,5))
    if(d.started===false&&!d.job_id&&!d.queued){
     toast.info(`All ${skipped.length} link${skipped.length===1?'':'s'} were already downloaded and were skipped`)
    }else{
     toast.success(`Download started, ${skipped.length} skipped`)
    }
   }else if(d.queued){
    toast.success('Added to queue')
   }else if(d.started===false){
    // nothing to do
   }else{
    toast.success('Download started')
   }
  }catch(e){toast.error(e instanceof Error?e.message:'Download failed')}
 }

 const downloadAnyway=async(report:Report)=>{
  const skippedUrls=report.skippedUrls||report.failures.map(f=>f.url)
  const titles:Record<string,string>={}
  skippedUrls.forEach(u=>{const t=report.skippedTitles?.[u]||infos[u]?.title;if(t)titles[u]=t})
  try{
   const d=await api('/api/download',{method:'POST',body:JSON.stringify({urls:skippedUrls,format,quality,folder:settings.folder||`${location.pathname}`,hevc:format==='MP4'&&settings.hevc,force:true,titles})})
   dismissReport(report.id)
   if(d.queued)toast.success('Added to queue')
   else toast.success('Download started')
  }catch(e){toast.error(e instanceof Error?e.message:'Download failed')}
 }

 const browse=async()=>{try{const r=await api('/api/pick-folder',{method:'POST',body:'{}'});if(r.folder){const s={...settings,folder:r.folder};setSettings(s);await api('/api/settings',{method:'PUT',body:JSON.stringify({settings:s})})}}catch(e){toast.error(e instanceof Error?e.message:'Could not open the folder picker')}}
 const openPath=async(path:string,endpoint:string)=>{try{await api(endpoint,{method:'POST',body:JSON.stringify({path})})}catch(e){toast.error(e instanceof Error?e.message:'Could not open the file')}}
 const clearQueue=async()=>{try{await api('/api/queue',{method:'DELETE'});toast.info('Queue cleared')}catch(e){toast.error(e instanceof Error?e.message:'Could not clear the queue')}}
 const removeQueue=async(id:string)=>{try{await api(`/api/queue/${encodeURIComponent(id)}`,{method:'DELETE'});toast.info('Removed from queue')}catch(e){toast.error(e instanceof Error?e.message:'Could not remove the batch')}}
 const clearHistory=async()=>{if(!(await toast.confirm('Remove all entries from history? Your files are not deleted.','Clear history','Cancel')))return;try{await api('/api/history',{method:'DELETE'});toast.success('History cleared');refreshHistory(query)}catch(e){toast.error(e instanceof Error?e.message:'Could not clear history')}}
 const removeHistory=async(time:string)=>{try{await api(`/api/history/${encodeURIComponent(time)}`,{method:'DELETE'});toast.success('History entry removed');refreshHistory(query)}catch(e){toast.error(e instanceof Error?e.message:'Could not remove the entry')}}
 const copyLink=async(url:string)=>{try{await navigator.clipboard.writeText(url);toast.success('Link copied')}catch{toast.error('Could not copy the link')}}
 const dismissReport=(id:string)=>setReports(old=>old.filter(report=>report.id!==id))
 const retryFailed=async(report:Report)=>{const count=report.failures.length;try{const d=await api('/api/retry-failed',{method:'POST',body:JSON.stringify({job_id:report.id})});if(d.retried===0)toast.info('No failed files to retry');else if(d.queued)toast.success(`Queued ${count} files for retry`);else toast.success(`Retrying ${count} files`)}catch(e){toast.error(e instanceof Error?e.message:'Could not retry the failed files')}}
 useEffect(()=>{api('/api/settings').then(s=>{const next={...defaults,...s};setSettings(next);setFormat(next.format);setQuality(next[`quality_${next.format}`]||defaults[`quality_${next.format}` as keyof typeof defaults])}).catch(e=>toast.error(e instanceof Error?e.message:'Could not load settings'))},[])
 useEffect(()=>{const es=new EventSource('/api/events');let initialized=false,seen:string|null=null;const addReport=(d:Done)=>{const failures=d.failures||[],failed=d.fail||failures.length;if(failed&&failures.length)setReports(old=>old.some(r=>r.id===d.id)?old:[{id:d.id,status:d.status,ok:d.ok,n:d.n,fail:failed,failures,kind:'failed' as const},...old].slice(0,5));return failed};es.onmessage=e=>{const next=JSON.parse(e.data) as Progress;if(!initialized){initialized=true;seen=next.done?.id??null;if(next.done)addReport(next.done)}else if(next.done?.id&&next.done.id!==seen){seen=next.done.id;const d=next.done;if(/cancel/i.test(d.status))toast.info('Batch cancelled');else{const failed=addReport(d);if(failed)toast.error(`${failed} of ${d.n} files failed. See the report below.`);else toast.success(d.status||'Batch finished')}}setProgress(next)};return()=>es.close()},[])
 useEffect(()=>{if(tab==='History')refreshHistory(query)},[tab,query,refreshHistory])
 // Size estimate effect.
 useEffect(()=>{const pending=urls.filter(u=>!flat.includes(u));if(!pending.length){setEstimating(false);return}let stale=false;setEstimating(true);const timer=setTimeout(async()=>{try{const data=await api('/api/info',{method:'POST',body:JSON.stringify({urls:pending,format,quality,hevc:format==='MP4'&&Boolean(settings.hevc)})});if(!stale)setInfos(old=>({...old,...Object.fromEntries(data.items.map((x:Info)=>[x.url,x]))}))}catch(e){if(!stale){const message=e instanceof Error?e.message:'Could not estimate media size';toast.error(message);setInfos(old=>({...old,...Object.fromEntries(pending.map(url=>[url,{url,error:message}]))}))}}finally{if(!stale)setEstimating(false)}},450);return()=>{stale=true;clearTimeout(timer)}},[urls.join('|'),format,quality,settings.hevc,flat.join('|')])
 // Duplicate tag effect: runs after urls/format/quality change, debounced.
 useEffect(()=>{if(!urls.length){setDupMap({});return}let stale=false;const timer=setTimeout(async()=>{try{const data=await api('/api/duplicates',{method:'POST',body:JSON.stringify({urls,format,quality})});if(stale)return;const map:Record<string,DupItem>={};(data.items as DupItem[]).forEach(item=>{if(item.status)map[item.url]=item});setDupMap(map)}catch{/* non-fatal */}},450);return()=>{stale=true;clearTimeout(timer)}},[urls.join('|'),format,quality])
 useEffect(()=>{const onFocus=async()=>{if(text.trim())return;const c=await readClipboard();if(c!==null&&/https?:\/\/[^\s<>"']+/i.test(c)&&c!==lastClipboard.current){lastClipboard.current=c;toast.info('Link pasted from clipboard');ingest(c)}};window.addEventListener('focus',onFocus);return()=>window.removeEventListener('focus',onFocus)},[text])
 const estimateFlat=(info:Info)=>{if(!info.flat||format!=='MP3'||!info.duration)return undefined;const match=quality.match(/\d+/);if(!match)return undefined;return info.duration*Number(match[0])*125}
 const sizeOf=(info:Info)=>info.size??estimateFlat(info)
 const jobFiles=progress.files||[],showJobBatch=urls.length===0&&jobFiles.length>1&&(progress.finished===false||(progress.fail||0)>0),viewInfos:Record<string,Info>=urls.length?infos:Object.fromEntries(jobFiles.map(f=>[f.url,{url:f.url,title:f.title,duration:f.duration,size:f.size}])),displayUrls=urls.length?urls:(showJobBatch?jobFiles.map(f=>f.url):[]),infoList=displayUrls.map(u=>viewInfos[u]).filter((x):x is Info=>Boolean(x)),known=infoList.filter(x=>!x.error),totalSize=known.reduce((a,x)=>a+(sizeOf(x)||0),0),totalDur=known.reduce((a,x)=>a+(x.duration||0),0),completeSizeEstimate=infoList.length===displayUrls.length&&known.length===displayUrls.length&&known.every(x=>Boolean(sizeOf(x))),showEstimateLoading=estimating&&urls.length>0
 const liveFailures=progress.finished===false&&!/cancel/i.test(progress.status)?(progress.failures||[]):[],liveId=progress.job_id||'',liveReport:LiveReport|null=liveFailures.length&&liveId&&liveId!==hiddenLive?{id:liveId,fail:progress.fail??liveFailures.length,failures:liveFailures}:null
 const previewTitle=displayUrls.length>1?`${displayUrls.length} Files`:known[0]?.title||infos[urls[0]]?.error||(displayUrls.length?'Reading details…':'Paste a link to get started')
 // "Downloaded before" tag for single-link preview.
 const singleDup=urls.length===1?dupMap[urls[0]]:undefined
 return <main className="shell" style={{'--accent':accent,'--accent-soft':format==='MP3'?'rgba(249,115,22,.2)':'rgba(117,71,255,.2)'} as React.CSSProperties}>
  <header className="header"><div className="brand"><div className="mark" style={{background:accent}}>{format==='MP3'?<AudioLines size={23}/>:<Play size={22} fill="currentColor"/>}</div><div><h1>Streamgrab</h1><p>Download video or audio from your favorite sites in a few clicks</p></div></div><nav className="tabs" aria-label="Main navigation"><span className="tab-indicator" aria-hidden="true" style={{transform:tab==='Download'?'translateX(0)':'translateX(calc(100% + 4px))'}}/><button className={tab==='Download'?'selected':''} onClick={()=>setTab('Download')}>Download</button><button className={tab==='History'?'selected':''} onClick={()=>setTab('History')}>History</button></nav></header>
  <div key={tab} className={'page-transition '+(tab==='History'?'from-right':'from-left')}>{tab==='Download'?<div className="stack">
   <section className="glass link-card"><label className="eyebrow">MEDIA LINK</label><div className="url-row"><input aria-label="Media links" placeholder="Paste a video, audio or playlist link" value={text} onChange={e=>ingest(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')add()}}/><button className="quiet" onClick={paste}><ClipboardPaste size={16}/>Paste</button><button className="quiet" disabled={!field.length||urls.length>=BATCH_LIMIT} onClick={add}><Plus size={16}/>Add</button><button className="quiet" onClick={clear}><X size={16}/>Clear</button></div>
    <div className="preview"><div className="preview-main"><div className="preview-title"><span className="preview-title-text" title={previewTitle}>{previewTitle}</span>{singleDup&&<span className="dup-tag" title={singleDup.status==='queued'?'Already in the queue':`Downloaded before on ${fmtDate(singleDup.time)}`}>{singleDup.status==='queued'?'In queue':'Downloaded before'}</span>}{showEstimateLoading&&<span className="estimate-loading" role="status" aria-live="polite"><span className="estimate-divider">·</span><span className="estimate-spinner" aria-hidden="true"/>Estimating…</span>}</div>{!showEstimateLoading&&<div className="preview-meta">{showJobBatch?`${progress.status}${progress.fail?` · ${progress.fail} failed`:''}`:displayUrls.length>1?[duration(totalDur),completeSizeEstimate?`~ ${bytes(totalSize)}${known.every(x=>x.hevc_est)?' est. HEVC':''}`:'',infoList.length<displayUrls.length?`Reading ${infoList.length}/${displayUrls.length}…`:'',infoList.length===displayUrls.length&&!completeSizeEstimate?'Size estimate unavailable':''].filter(Boolean).join(' · '):known[0]?[duration(known[0].duration),sizeOf(known[0])?`~ ${bytes(sizeOf(known[0]))}${known[0].hevc_est?' est. HEVC':''}`:'Size estimate unavailable'].filter(Boolean).join(' · '):infos[urls[0]]?.error||'Length and estimated size will show here'}</div>}</div>{displayUrls.length>1&&<button className="icon quiet" aria-label="Toggle batch list" onClick={()=>setOpen(!open)}>{open?<ChevronUp/>:<ChevronDown/>}</button>}{open&&<div className="batch">{displayUrls.map((u,i)=>{const info=infos[u],f=progress.files?.find(x=>x.url===u),size=info?sizeOf(info):undefined,failed=Boolean(f?.status.startsWith('Failed')),name=info?.title||f?.title||u,dup=dupMap[u];return <div className={'batch-row'+(failed?' failed':'')} key={u}><span className="num">{i+1}</span><span className="batch-name" title={name}>{name}</span>{dup&&<span className="dup-tag dup-tag-sm" title={dup.status==='queued'?'Already in the queue':`Downloaded before on ${fmtDate(dup.time)}`}>{dup.status==='queued'?'In queue':'Downloaded'}</span>}<span className="batch-meta" title={f?.status}>{f?.status||info?.error|| (info?`${duration(info.duration)} · ${size?bytes(size):'Size estimate unavailable'}`:'Reading')}</span></div>})}</div>}</div>
   </section>
   <section className="glass options"><div className="option-top"><div><label className="eyebrow">FORMAT</label><div className="seg format-seg"><span className="seg-indicator" aria-hidden="true" style={{transform:format==='MP4'?'translateX(0)':'translateX(calc(100% + 4px))'}}/><button className={format==='MP4'?'active':''} onClick={()=>changeFormat('MP4')}><Video size={16}/>MP4 · Video</button><button className={format==='MP3'?'active':''} onClick={()=>changeFormat('MP3')}><AudioLines size={16}/>MP3 · Audio</button></div></div><div className="quality"><label className="eyebrow" htmlFor="quality">QUALITY</label><select id="quality" value={quality} onChange={e=>{setQuality(e.target.value);save({[`quality_${format}`]:e.target.value})}}>{qualityOptions[format as keyof typeof qualityOptions].map(q=><option key={q}>{q}</option>)}</select></div></div>
    <label className="eyebrow save-label">SAVE TO</label><div className="url-row folder-row"><input aria-label="Download folder" value={settings.folder||''} onChange={e=>save({folder:e.target.value})}/><button className="quiet" onClick={browse}><FolderOpen size={16}/>Browse</button><button className="quiet" onClick={()=>settings.folder&&openPath(settings.folder,'/api/open-folder')}>Open</button></div><label className={`switch-line ${format!=='MP4'?'disabled':''}`}><input type="checkbox" checked={format==='MP4'&&Boolean(settings.hevc)} disabled={format!=='MP4'} onChange={e=>save({hevc:e.target.checked})}/><span className="switch"></span>Convert to HEVC (H.265) after download · smaller file, slower</label></section>
   <div className="actions"><button className="primary" onClick={()=>download()} disabled={!urls.length||scanning>0}><DownloadIcon size={17}/>{running?'Add to queue':'Download'}</button><button className="cancel" disabled={progress.finished!==false} onClick={()=>api('/api/cancel',{method:'POST',body:'{}'}).catch(e=>toast.error(e.message))}>Cancel</button></div>
   {Boolean(progress.queue?.length)&&<section className="glass queue-card"><div className="queue-head"><span className="eyebrow">UP NEXT</span><button className="quiet small" onClick={clearQueue}><Trash2 size={14}/>Clear queue</button></div><div className="queue-list">{progress.queue!.map(batch=><div className="queue-row" key={batch.id}><span className="queue-count">{batch.n} {batch.n===1?'file':'files'}</span><span className="queue-meta" title={`${batch.fmt} · ${batch.q.replace(String.fromCharCode(0xfffd),'·')}`}>{batch.fmt} · {batch.q.replace(String.fromCharCode(0xfffd),'·')}</span><button className="icon quiet" aria-label="Remove queued batch" onClick={()=>removeQueue(batch.id)}><X size={15}/></button></div>)}</div></section>}
   <section className="glass progress-card"><div className="progress-head"><span className={`status-dot ${progress.status==='Download successful'||progress.status.includes('complete')?'good':''}`}></span><strong>{progress.status}</strong><button className="show-file" disabled={!progress.last_path} onClick={()=>progress.last_path&&openPath(progress.last_path,'/api/reveal-file')}>Show file</button><span className="percent">{Math.floor(progress.percent||0)}%</span></div><div className="track"><div className="fill" style={{width:`${progress.percent||0}%`}}/></div><div className="stats"><div><label>DOWNLOADED</label><b>{progress.total?`${bytes(progress.downloaded)} / ${bytes(progress.total)}`:'—'}</b></div><div><label>REMAINING</label><b>{progress.total?bytes(progress.remaining):'—'}</b></div><div><label>SPEED · ETA</label><b>{progress.speed?`${bytes(progress.speed)}/s · ${duration(progress.eta)}`:'—'}</b></div></div></section>
   {(liveReport||reports.length>0)&&<section className="reports" aria-label="Download report">
    {liveReport&&<article className="glass report-card" key={`live-${liveReport.id}`}><div className="report-head"><strong>{liveReport.fail} failed so far</strong><div className="report-tools"><button className="icon quiet" aria-label="Dismiss report" onClick={()=>setHiddenLive(liveReport.id)}><X size={15}/></button></div></div><FailureList failures={liveReport.failures} onCopy={copyLink}/></article>}
    {reports.map(report=>report.kind==='skipped'?(
     <article className="glass report-card report-card-skipped" key={report.id}>
      <div className="report-head">
       <div><strong className="report-title-skipped">{report.n} song{report.n===1?'':'s'} skipped</strong><span className="report-sub">Already downloaded or already queued:</span></div>
       <div className="report-tools"><button className="quiet small download-anyway" onClick={()=>downloadAnyway(report)}>Download anyway</button><button className="icon quiet" aria-label="Dismiss report" onClick={()=>dismissReport(report.id)}><X size={15}/></button></div>
      </div>
      <FailureList failures={report.failures} onCopy={copyLink}/>
     </article>
    ):(
     <article className="glass report-card" key={report.id}><div className="report-head"><div><strong>{report.ok}/{report.n} files downloaded</strong><span className="report-sub">Files that failed:</span></div><div className="report-tools"><button className="quiet small retry" onClick={()=>retryFailed(report)}>Retry failed</button><button className="icon quiet" aria-label="Dismiss report" onClick={()=>dismissReport(report.id)}><X size={15}/></button></div></div><FailureList failures={report.failures} onCopy={copyLink}/></article>
    ))}
   </section>}
  </div>:<section className="history"><div className="history-tools"><div className="search"><Search size={17}/><input placeholder="Search downloads" value={query} onChange={e=>setQuery(e.target.value)}/></div><button className="quiet" onClick={clearHistory}><Trash2 size={16}/>Clear all</button></div><p className="count">{history.length} downloads, newest first</p><div className="history-list">{history.length?history.map((e,i)=><div className="history-group" key={`${e.time}-${i}`}>{(i===0||dayLabel(e.time)!==dayLabel(history[i-1].time))&&<div className="day-label">{dayLabel(e.time)}</div>}<article className="glass history-row" key={`${e.time}-${i}-row`}><div className="badge" style={{background:e.format==='MP4'?'#8b6cff':'#f97316'}}>{e.format}</div><div className="history-info"><div className="history-title" title={e.title}>{e.title}{i===0&&!query&&<span className="latest">LATEST</span>}</div><div className="history-meta" title={`${new Date(e.time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})} · ${bytes(e.size)} · ${e.quality?.replace(String.fromCharCode(0xfffd),'·')||''}${!e.exists?' · file moved or deleted':''}`}>{new Date(e.time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})} · {bytes(e.size)} · {e.quality?.replace(String.fromCharCode(0xfffd),'·')}{!e.exists&&<span className="missing"> · file moved or deleted</span>}</div></div><div className="row-actions"><button className="quiet small" disabled={!e.exists} onClick={()=>openPath(e.path,'/api/open-file')}><ExternalLink size={15}/>Open</button><button className="quiet small" disabled={!e.exists} onClick={()=>openPath(e.path,'/api/history-folder')}><FolderOpen size={15}/>Folder</button><button className="quiet small" onClick={()=>copyLink(e.url)}><Copy size={15}/>Link</button><button className="icon quiet" aria-label="Delete history entry" onClick={()=>removeHistory(e.time)}><Trash2 size={15}/></button></div></article></div>):<p className="empty">Nothing here yet. Your downloads will appear in this list.</p>}</div></section>}</div>
  <Toaster/>
 </main>
}
