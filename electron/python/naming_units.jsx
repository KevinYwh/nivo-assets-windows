// Artboard rectangles are points in Illustrator and pixels in Photoshop.
function namingUnits(doc,isPS){
  var unit=isPS?app.preferences.rulerUnits:doc.rulerUnits;
  var key=String(unit).toLowerCase(),suffix="",factor=1;
  if(key.indexOf("pixel")>=0){suffix="";}
  else if(key.indexOf("millimeter")>=0||key==="units.mm"){suffix="mm";factor=25.4/72;}
  else if(key.indexOf("centimeter")>=0||key==="units.cm"){suffix="cm";factor=2.54/72;}
  else if(key.indexOf("inch")>=0){suffix="in";factor=1/72;}
  else if(key.indexOf("pica")>=0){suffix="pc";factor=1/12;}
  else if(key.indexOf("point")>=0){suffix="pt";factor=1;}
  else if(key==="rulerunits.qs"){suffix="Q";factor=25.4/72/0.25;}
  else throw new Error("当前文档尺寸单位暂不支持，请改用像素、毫米、厘米、英寸、点或派卡。");
  if(isPS&&suffix)factor*=72/Number(doc.resolution);
  if(!isPS&&typeof doc.scaleFactor==="number"&&doc.scaleFactor>0)factor*=doc.scaleFactor;
  return {suffix:suffix,factor:factor};
}
function namingSize(value,unit){
  var size=Math.abs(value*unit.factor);
  return String(unit.suffix?Math.round(size*100)/100:Math.round(size));
}
