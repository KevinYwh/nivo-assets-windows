import {ExternalLink} from "lucide-react"

export const OFFICIAL_WEBSITE_URL="https://flowstudio.top"

export function AboutWebsite({onOpen}:{onOpen(url:string):void}) {
  return <div className="about-website">
    <span>官方网站</span>
    <button type="button" onClick={()=>onOpen(OFFICIAL_WEBSITE_URL)} aria-label="在系统浏览器中打开官方网站 https://flowstudio.top" title="在系统浏览器中打开">
      {OFFICIAL_WEBSITE_URL}<ExternalLink size={14} aria-hidden="true"/>
    </button>
  </div>
}
