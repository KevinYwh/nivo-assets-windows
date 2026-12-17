import {DEFAULT_TAG_PREFERENCES,validateTagPreferences,type TagPreferences} from "../src/shared/imageTags"
export function installTagFixtures(){
 let preferences=structuredClone(DEFAULT_TAG_PREFERENCES)
 const listeners=new Set<(value:TagPreferences)=>void>()
 Object.assign(window.nivo,{imageTags:{getPreferences:async()=>structuredClone(preferences),savePreferences:async(value:TagPreferences)=>{preferences=validateTagPreferences(value);for(const listener of listeners)listener(structuredClone(preferences));return structuredClone(preferences)},onChanged:(callback:(value:TagPreferences)=>void)=>{listeners.add(callback);return()=>listeners.delete(callback)}}})
}
