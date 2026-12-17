export function redactDiagnostic(value:string):string {
  return value.replace(/->[^\r\n]*/g,'[脚本内容已隐藏]').replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\r\n"<>]*/g,'[本地路径已隐藏]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[^\s"']+)/gi,'[密钥已隐藏]')
    .replace(/((?:api[_-]?key|access[_-]?token|private[_-]?token|authorization)\s*["']?\s*[:=]\s*["']?)[^\s,"'}]+/gi,'$1[已隐藏]')
    .slice(0,6000)
}
export function operationError(message:string,app:'PS'|'AI',phase:string,version?:string){
 const raw=redactDiagnostic(message),marker=raw.match(/\[NIVO_SCRIPT app=(PS|AI) version=([^\s\]]+) operation=([^\s\]]+) line=(\d+)\]/),board=raw.match(/\[NIVO_BOARD app=(PS|AI) version=([^\s\]]+)/)
 let kind='SCRIPT',title='操作未完成',guide=['在 Adobe 中确认当前工程与 EN 母版，然后重新扫描。','请复制诊断信息反馈；不要连续重试付费翻译。']
 if(/回滚失败|恢复失败|RESTORE_FAILED/i.test(raw)){kind='RESTORE';title='工程恢复状态需人工检查';guide=['停止后续生成，不要覆盖原工程。','切回 Adobe 检查结果，另存副本并反馈诊断信息。']}
 else if(/NIVO_BOARD|文字区域宽高必须大于零/.test(raw)){kind='BOARD-BOUNDS';title='画板边界读取异常';guide=['这发生在生成预检，不能据此认定文字框或译文有问题，请勿盲目改文字框。','在 Adobe 确认原生画板可选中，再重新扫描；仍失败时复制诊断信息，保留工程副本供排查。']}
 else if(/超时|timeout|timed out/i.test(raw)){kind='TIMEOUT';title='操作等待超时';guide=['切回 Adobe，检查文字更新、缺字体、颜色配置或其他提示框，并手动处理。','确认软件没有忙碌、当前任务已结束后再重新扫描；不要重复点击生成。']}
 else if(/未检测到|没有打开|NO_DOC|RPC|权限等级/i.test(raw)){kind='CONNECTION';title='无法连接 Adobe';guide=['打开目标 Adobe 软件与工程，关闭阻塞提示框。','检查 Assets 与 Adobe 是否采用相同权限运行；多版本并存时确认连接的版本。']}
 else if(/已切换|已变化|重新扫描|过期/i.test(raw)){kind='STALE';title='工程状态已变化';guide=['保留已完成的结果，重新扫描当前工程。','重新确认母版和目标语种，不直接重复应用旧任务。']}
 else if(/字体|font/i.test(raw)){kind='FONT';title='字体或文字样式处理失败';guide=['在 Adobe 中检查相关文字层的字体是否可用及是否需要更新文字。','请用项目副本测试，勿先统一字体或删除混合样式；复制诊断信息反馈。']}
 else if(/401|403|密钥|鉴权|未配置|配置并启用/i.test(raw)){kind='AI-AUTH';title='AI 服务配置不可用';guide=['在设置 → AI 服务检查密钥、启用状态与发送文案授权。','不要把密钥放进截图或反馈信息；验证后再手动重试。']}
 else if(/429|限流|网络|fetch|network/i.test(raw)){kind='NETWORK';title='服务连接或限流问题';guide=['检查网络及服务额度，稍后手动重试。','已返回的译文保留时优先应用现有预览，避免重复付费。']}
 const code=`NIVO-${app}-${phase.toUpperCase()}-${kind}`
 const adobeVersion=marker?.[2]||board?.[2]||version||'未取得（请补充 Adobe 完整版本号）'
 return {code,title,guide,raw,phase,adobeVersion,line:marker?.[4]||'未取得'}
}
