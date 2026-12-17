import React from "react"
import {createRoot} from "react-dom/client"
import {AboutWebsite} from "../src/renderer/src/AboutWebsite"
import "../src/renderer/src/styles.css"
import "../src/renderer/src/nivo-v6.css"
import "../src/renderer/src/nivo-suite-foundation.css"

createRoot(document.getElementById('root')!).render(<div className="dialog-backdrop"><section className="app-dialog settings-dialog settings-dialog-about"><header><h2>关于与更新</h2></header><div className="settings-layout"><nav className="settings-tabs"><button className="active">关于与更新</button></nav><div className="settings-content"><div className="settings-pane about-settings-pane"><div className="about-body"><section className="about-overview-card"><div className="about-logo" aria-hidden="true"/><div className="about-overview-copy"><div className="about-brand"><h3>Nivo Assets</h3></div><p className="about-description">面向设计资产管理与 Adobe 工作流的 Nivo 家族工具</p><AboutWebsite onOpen={url=>{document.documentElement.dataset.opened=url;document.documentElement.dataset.clicks=String(Number(document.documentElement.dataset.clicks||0)+1)}}/></div></section></div></div></div></div></section></div>)
