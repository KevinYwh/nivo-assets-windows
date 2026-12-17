import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {runInNewContext} from 'node:vm'
import {it,expect} from 'vitest'
const script=readFileSync(resolve('python/naming_units.jsx'),'utf8')
it('formats document units without pixel suffix or floating point noise',()=>{
 const format=(key:string,points:number,scaleFactor=1)=>runInNewContext(`${script};var u=namingUnits(doc,false);namingSize(value,u)+u.suffix`,{doc:{rulerUnits:key,scaleFactor},value:points})
 expect(format('RulerUnits.Millimeters',1750*72/25.4)).toBe('1750mm')
 expect(format('RulerUnits.Millimeters',850.5*72/25.4)).toBe('850.5mm')
 expect(format('RulerUnits.Centimeters',72)).toBe('2.54cm')
 expect(format('RulerUnits.Inches',144)).toBe('2in')
 expect(format('RulerUnits.Pixels',1500)).toBe('1500')
 expect(format('RulerUnits.Points',72)).toBe('72pt')
 expect(format('RulerUnits.Picas',72)).toBe('6pc')
 expect(format('RulerUnits.Qs',72/25.4)).toBe('4Q')
 expect(format('RulerUnits.Millimeters',175*72/25.4,10)).toBe('1750mm')
 expect(()=>format('RulerUnits.Unknown',1)).toThrow()
})
it('uses Photoshop document resolution for physical dimensions',()=>{
 const result=runInNewContext(`${script};var u=namingUnits(doc,true);namingSize(3000,u)+u.suffix`,{doc:{resolution:300},app:{preferences:{rulerUnits:'Units.MM'}}})
 expect(result).toBe('254mm')
})
