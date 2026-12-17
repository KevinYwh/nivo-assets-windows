import React from 'react'
import {createRoot} from 'react-dom/client'
import {AIServiceSettings} from '../src/renderer/src/AIServiceSettings'
import {defaultBrandTranslationRules,validateBrandTranslationRules} from '../src/shared/brandTranslation'
import '../src/renderer/src/styles.css'
import '../src/renderer/src/nivo-v6.css'
import '../src/renderer/src/nivo-suite-foundation.css'
let rules=defaultBrandTranslationRules()
Object.assign(window,{nivo:{ai:{status:async()=>({configured:false,enabled:false,consent:false,persistent:false}),loadTranslationRules:async()=>rules,checkTranslationRules:async()=>({version:"test-v2",rules:defaultBrandTranslationRules()}),defaultTranslationRules:async()=>defaultBrandTranslationRules(),saveTranslationRules:async(value:unknown)=>{rules=validateBrandTranslationRules(value);document.documentElement.dataset.saves=String(Number(document.documentElement.dataset.saves||0)+1);return rules}},system:{openExternal:async()=>{}}}})
document.documentElement.dataset.theme='dark'
createRoot(document.getElementById('root')!).render(<section className="settings-dialog"><header>AI 服务</header><div className="settings-layout"><nav className="settings-tabs"><button>AI 服务</button></nav><div className="settings-content"><AIServiceSettings/></div></div></section>)
