import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {AlertTriangle} from 'lucide-react'
import {operationError} from './operationError'
export function OperationErrorDialog({message,app,phase,version,appVersion,onClose}:{message:string;app:'PS'|'AI';phase:string;version?:string;appVersion:string;onClose():void}){
 const error=operationError(message,app,phase,version),root=useRef<HTMLElement>(null),[copied,setCopied]=useState(''),[id]=useState(()=>crypto.randomUUID()),[time]=useState(()=>new Date().toISOString())
 const phaseName:Record<string,string>={scanning:'扫描母版',checking:'检查设置',translating:'翻译文案',preflight:'生成预检',generating:'生成语种组',refreshing:'刷新预览',idle:'设置与定位'}
 const report=[`Nivo 多语种诊断 ${id}`,`时间：${time}`,`错误代号：${error.code}`,`阶段：${phase}`,`Assets：${appVersion}`,`Adobe：${app} ${error.adobeVersion}`,`脚本行：${error.line}`,`平台：${navigator.platform}`,`详情：${error.raw}`].join('\n')
 useEffect(()=>{const before=document.activeElement as HTMLElement|null,background=[...document.body.children].filter((node):node is HTMLElement=>node instanceof HTMLElement&&!node.contains(root.current)).map(node=>({node,inert:node.inert}));background.forEach(({node})=>{node.inert=true});root.current?.focus();return()=>{background.forEach(({node,inert})=>{node.inert=inert});if(before?.isConnected)before.focus()}},[])
 return createPortal(<div className="commerce-task-overlay operation-error-overlay" onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();onClose()}if(event.key==='Tab'){const nodes=[...(root.current?.querySelectorAll<HTMLElement>('button,summary,textarea')||[])],first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(document.activeElement===first||document.activeElement===root.current)){event.preventDefault();last?.focus()}else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===root.current)){event.preventDefault();first?.focus()}}}}><section ref={root} className="translation-work-dialog operation-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="operation-error-title" tabIndex={-1}>
 <header className="operation-error-heading error-notice"><h2 id="operation-error-title"><AlertTriangle size={18} aria-hidden="true"/>{error.title}</h2><p>错误代号：<strong>{error.code}</strong></p><p>失败阶段：{phaseName[phase]||phase} · Adobe {error.adobeVersion}</p></header>
 <ol>{error.guide.map(text=><li key={text}>{text}</li>)}</ol><p>生成失败不代表所有组都已回滚，请检查下方逐组结果；不要直接覆盖保存原工程。</p>
 <details><summary>技术信息与反馈编号</summary><textarea aria-label="错误诊断信息" readOnly value={report}/><p>已隐藏常见路径与密钥格式。发送前仍请检查是否包含敏感文字；不会自动上传。</p></details>
 <div className="ml-toolbar"><button onClick={()=>void navigator.clipboard.writeText(report).then(()=>setCopied('已复制诊断信息')).catch(()=>setCopied('复制失败，请展开技术信息手动复制'))}>复制诊断信息</button><button className="primary" onClick={onClose}>知道了</button></div><span role="status">{copied}</span>
 </section></div>,document.body)
}
