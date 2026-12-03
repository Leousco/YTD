import {useSyncExternalStore} from 'react'
import {X} from 'lucide-react'

type Kind='success'|'error'|'info'|'loading'|'confirm'
export type ToastItem={id:number;kind:Kind;text:string;yes?:string;no?:string;resolve?:(value:boolean)=>void}

let items:ToastItem[]=[]
let nextId=1
const listeners=new Set<()=>void>()
const timers=new Map<number,number>()

const emit=()=>listeners.forEach(listener=>listener())
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}}
const snapshot=()=>items
const clearTimer=(id:number)=>{const timer=timers.get(id);if(timer!==undefined){clearTimeout(timer);timers.delete(id)}}
const remove=(id:number)=>{clearTimer(id);items=items.filter(item=>item.id!==id);emit()}

const push=(kind:Kind,text:string,options:{yes?:string;no?:string;resolve?:(value:boolean)=>void;ttl?:number}={})=>{
  const item:ToastItem={id:nextId++,kind,text,yes:options.yes,no:options.no,resolve:options.resolve}
  const next=[...items,item]
  while(next.length>4){
    const index=next.findIndex(entry=>entry.kind!=='confirm'&&entry.kind!=='loading')
    if(index<0)break
    clearTimer(next[index].id)
    next.splice(index,1)
  }
  items=next
  if(options.ttl!==undefined)timers.set(item.id,window.setTimeout(()=>remove(item.id),options.ttl))
  emit()
  return item.id
}

const dismiss=(id:number)=>remove(id)

const answer=(id:number,value:boolean)=>{
  const item=items.find(entry=>entry.id===id)
  if(!item)return
  items=items.filter(entry=>entry.id!==id)
  emit()
  item.resolve?.(value)
}

const confirm=(text:string,yesLabel='Yes',noLabel='No')=>new Promise<boolean>(resolve=>{
  push('confirm',text,{yes:yesLabel,no:noLabel,resolve})
})

export const toast={
  success:(text:string)=>push('success',text,{ttl:3500}),
  error:(text:string)=>push('error',text,{ttl:5500}),
  info:(text:string)=>push('info',text,{ttl:3500}),
  loading:(text:string)=>push('loading',text),
  dismiss,
  confirm,
}

export function Toaster(){
  const list=useSyncExternalStore(subscribe,snapshot,snapshot)
  return <div className="toaster" aria-live="polite" aria-atomic="false">
    {list.slice(-4).map(item=><div key={item.id} className={`toast toast-${item.kind}`} role={item.kind==='error'?'alert':'status'}>
      <span className="toast-indicator" aria-hidden="true"/>
      <span className="toast-text">{item.text}</span>
      {item.kind==='confirm'?<div className="toast-actions"><button onClick={()=>answer(item.id,true)}>{item.yes}</button><button onClick={()=>answer(item.id,false)}>{item.no}</button></div>:<button className="toast-close" aria-label="Dismiss" onClick={()=>dismiss(item.id)}><X size={13}/></button>}
    </div>)}
  </div>
}
