import type {MultilingualScan} from "./multilingual"

export const DEFAULT_TRANSLATION_LANGUAGES=["DE","ES","FR","IT","NL","PT"] as const
export const EXTRA_TRANSLATION_LANGUAGES=["PL","CS","RO","HU","EL","SV","DA","FI","NO","TR","JA","KO"] as const
const languageNames: Record<string,string> = {EN:"英语（母版）",DE:"德语",ES:"西班牙语",FR:"法语",IT:"意大利语",NL:"荷兰语",PT:"葡萄牙语",PL:"波兰语",CS:"捷克语",RO:"罗马尼亚语",HU:"匈牙利语",EL:"希腊语",SV:"瑞典语",DA:"丹麦语",FI:"芬兰语",NO:"挪威语",TR:"土耳其语",JA:"日语",KO:"韩语"}
export function translationLanguageLabel(code:string){return languageNames[code] ? `${languageNames[code]} · ${code}` : code}
export interface TranslationPreferences {targetLanguages:string[];protectedTerms:string[];app?:"PS"|"AI"}
export const DEFAULT_TRANSLATION_PREFERENCES:TranslationPreferences={targetLanguages:[...DEFAULT_TRANSLATION_LANGUAGES],protectedTerms:[]}
export interface TranslationInput {
  jobId:string;scan:MultilingualScan;groupIds:number[];targetLanguages:string[];protectedTerms:string[]
}
export interface TranslationGroup {
  groupId:number;signature:string;sourceLanguage:"EN"
  texts:Array<{layerId:number;source:string;translations:Record<string,string>;styleSegments?:Record<string,TranslationStyleSegment[]>}>
}
export interface TranslationStyleSegment {styleId:string;text:string}
export interface TranslationIssue {groupId?:number;layerId?:number;language?:string;message:string}
export interface TranslationResult {
  protectedTerms?:string[]
  jobId:string;groups:TranslationGroup[];issues:TranslationIssue[]
  requests:number;tokens:number;elapsedMs:number;cacheHits:number;inputBytes:number;usageUnknown:boolean
}
export interface TranslationProgress {jobId:string;completed:number;total:number;elapsedMs:number;tokens:number;requests:number}
