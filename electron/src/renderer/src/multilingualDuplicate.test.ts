import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {describe,expect,it} from 'vitest'

const script=readFileSync('python/multilingual_ps.jsx','utf8')
const helpers=script.slice(script.indexOf('  function smartObjectGeometry('),script.indexOf('  // Layout helpers begin'))
function fixture(dx=0,dy=0,nonuniform=false,wrongParent=false,stuck=false,textOnly=false,masked=false,changedStyle=false){
  const unit=(value:number)=>({as:()=>value})
  const item=(x:number,y:number,text:boolean):any=>({typename:'ArtLayer',kind:text?'TEXT':'PIXEL',xy:[x,y],
    get textItem(){return {position:this.xy.map(unit),contents:'Source',kind:'POINT'}},
    translate(a:number,b:number){if(!stuck){this.xy[0]+=a;this.xy[1]+=b}},
    get bounds(){return [this.xy[0],this.xy[1],this.xy[0]+40,this.xy[1]+20].map((value:number,i:number)=>unit(value+(this.boundsNoise?.[i]||0)))}})
  const original:any={id:36,typename:'LayerSet',parent:{id:231},layers:[item(810,650,true),item(900,750,textOnly)]}
  const copy:any={id:99,typename:'LayerSet',parent:{id:wrongParent?999:231},layers:[item(810+dx,650+dy,true),item(900+dx+(nonuniform?4:0),750+dy,textOnly)],removed:false,
    translate(x:number,y:number){if(!stuck)for(const leaf of this.layers){leaf.xy[0]+=x;leaf.xy[1]+=y}},remove(){this.removed=true}}
  original.duplicate=(relative:any,placement:string)=>{expect(relative).toBe(original);expect(placement).toBe('BEFORE');return copy}
  original.layers.forEach((v:any,i:number)=>{v.id=i+1});copy.layers.forEach((v:any,i:number)=>{v.id=i+11})
  const duplicate=runInNewContext(`${helpers};duplicateInPlace`,{px:(v:number)=>v,rect:(layer:any)=>layer.bounds.map((v:any)=>v.as('px')),isFinite,LayerKind:{TEXT:'TEXT'},TextType:{PARAGRAPHTEXT:'PARAGRAPH'},ElementPlacement:{PLACEBEFORE:'BEFORE'},stringify:JSON.stringify,s2t:(v:string)=>v,DescValueType:{DOUBLETYPE:1,INTEGERTYPE:2,UNITDOUBLE:3},
    descriptor:(id:number)=>{
      const leaf=[...original.layers,...copy.layers].find(v=>v.id===id)
      return {hasKey:(key:string)=>(masked&&key==='hasUserMask')||(leaf?.smart&&key==='smartObjectMore'),getBoolean:()=>true,
        getObjectValue:(key:string)=>key==='smartObjectMore'?{hasKey:(name:string)=>['transform','nonAffineTransform'].includes(name),getList:(name:string)=>{
          const [x,y]=leaf.xy,values=leaf[name]||[x,y,x+40,y,x+40,y+20,x,y+20]
          return {count:values.length,getType:()=>1,getDouble:(i:number)=>values[i]}
        }}:{id}}
    },canonicalTypography:(value:any)=>changedStyle&&value.id>=11?'changed':'original',transformValue:()=>null,sameTransform:()=>true})
  return {original,copy,run:()=>duplicate(original)}
}
describe('Photoshop in-place duplication',()=>{
  it('explicitly inserts a sibling and preserves unchanged coordinates',()=>{
    const f=fixture();expect(f.run()).toBe(f.copy);expect(f.copy.layers[0].xy).toEqual([810,650])
  })
  it('corrects a uniform legacy artboard offset for text and graphics',()=>{
    const f=fixture(552,604);f.run();expect(f.copy.layers.map((v:any)=>v.xy)).toEqual([[810,650],[900,750]])
    expect(f.original.layers[0].xy).toEqual([810,650])
  })
  it.each(['nonuniform','wrongParent','stuck'])('rejects %s instead of silently generating misplaced content',(mode)=>{
    const f=fixture(552,604,mode==='nonuniform',mode==='wrongParent',mode==='stuck')
    expect(f.run).toThrow(/回滚/);expect(f.copy.removed).toBe(true)
  })
  it('repairs independent text-only offsets and rechecks actual anchors',()=>{
    const f=fixture(552,604,true,false,false,true);f.run()
    expect(f.copy.layers.map((v:any)=>v.xy)).toEqual([[810,650],[900,750]])
  })
  it.each(['masked','changedStyle','stuck'])('rejects unsafe individual text repair: %s',(mode)=>{
    const f=fixture(552,604,true,false,mode==='stuck',true,mode==='masked',mode==='changedStyle')
    expect(f.run).toThrow(/回滚/);expect(f.copy.removed).toBe(true)
  })
  it('includes IDs and numeric geometry in a failed-copy diagnostic, not source copy',()=>{
    const f=fixture(552,604,true)
    expect(f.run).toThrow(/NIVO_DUPLICATE sourceId=36 targetId=99 geometry=/)
  })
  it('ignores stale rendered smart-object bounds when native corners are unchanged',()=>{
    const f=fixture()
    f.original.layers[1].smart=f.copy.layers[1].smart=true
    f.original.layers[1].boundsNoise=[0,-1,1,0]
    expect(f.run()).toBe(f.copy)
    expect(f.copy.layers[1].xy).toEqual([900,750])
  })
  it('still corrects a real uniform shift using smart-object corners, not rounded bounds',()=>{
    const f=fixture(552,604)
    f.original.layers[1].smart=f.copy.layers[1].smart=true
    f.original.layers[1].boundsNoise=[0,-1,1,0]
    f.run();expect(f.copy.layers[1].xy).toEqual([900,750])
  })
  it('rejects even a one-pixel independent smart-object move',()=>{
    const f=fixture()
    f.original.layers[1].smart=f.copy.layers[1].smart=true
    f.copy.layers[1].xy[0]+=1
    expect(f.run).toThrow(/回滚/)
  })
  it.each(['transform','nonAffineTransform'])('rejects a changed %s corner even when rendered bounds match',(key)=>{
    const f=fixture()
    f.original.layers[1].smart=f.copy.layers[1].smart=true
    f.copy.layers[1][key]=[900,750,939,750,940,770,900,770]
    expect(f.run).toThrow(/回滚/)
  })
})
