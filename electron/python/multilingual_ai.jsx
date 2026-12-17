// Illustrator layer-only EN generation. No save, external commands or network.
try {
  function require(value,message){if(!value)throw new Error(message);}
  require(app.documents.length,"Illustrator 当前没有打开文档。");
  var doc=app.activeDocument;
  var registry=$.global.__nivoIllustratorTranslation;
  // Never keep native DOM references across DoJavaScript calls. Closed document
  // references can invalidate Illustrator's scripting objects (including peers).
  if(!registry||registry.version!==2)registry=$.global.__nivoIllustratorTranslation={version:2,next:1,ids:{},keys:{}};
  var documentPath="";
  try{documentPath=doc.fullName.fsName;}catch(_){}
  var documentKey=documentPath?"file:"+documentPath.toLowerCase():"unsaved:"+doc.name,localObjects={};
  function allocate(key){key="$"+documentKey+"|"+key;if(!registry.ids[key]){registry.ids[key]=registry.next++;registry.keys[String(registry.ids[key])]=key;}return registry.ids[key];}
  var documentId=allocate("document");
  function layerKey(layer){var parts=[];while(layer&&layer.typename==="Layer"){
    var owner=layer.parent,ordinal=0;for(var i=0;i<owner.layers.length;i++){if(owner.layers[i]===layer)break;if(String(owner.layers[i].name)===String(layer.name))ordinal++;}
    parts.unshift(String(layer.name).length+":"+layer.name+":"+ordinal);layer=owner;
  }return parts.join("/");}
  function identity(object){
    if(object===doc)return documentId;
    var key=object.typename==="Layer"?"layer:"+layerKey(object):"item:"+String(object.uuid);
    var id=allocate(key);localObjects["$"+id]=object;return id;
  }
  function indexLayers(parent){for(var i=0;i<parent.layers.length;i++){identity(parent.layers[i]);indexLayers(parent.layers[i]);}}
  function byId(id){
    if(localObjects["$"+id])return localObjects["$"+id];
    var key=registry.keys[String(id)],prefix="$"+documentKey+"|item:";
    if(key&&key.indexOf(prefix)===0)try{return doc.getPageItemFromUuid(key.slice(prefix.length));}catch(_){}
    return null;
  }
  function trim(value){return String(value||"").replace(/^\s+|\s+$/g,"");}
  function includes(values,value){for(var i=0;i<values.length;i++)if(values[i]===value)return true;return false;}
  function code(layer){return trim(layer.name).toUpperCase();}
  var known="|EN|DE|ES|FR|IT|NL|PT|PL|JA|KO|ZH|AR|TR|SV|DA|FI|NO|CS|RO|HU|EL|UK|RU|";
  function language(layer){var name=code(layer);return known.indexOf("|"+name+"|")>=0?name:"";}
  function near(a,b){return Math.abs(Number(a)-Number(b))<0.001;}
  function sameArray(a,b){if(!a||!b||a.length!==b.length)return false;for(var i=0;i<a.length;i++)if(!near(a[i],b[i]))return false;return true;}
  function rect(item){var b=item.geometricBounds;return [b[0],-b[1],b[2],-b[3]];}
  function boardRects(){var out=[];for(var b=0;b<doc.artboards.length;b++){var r=doc.artboards[b].artboardRect;out.push([r[0],-r[1],r[2],-r[3]]);}return out;}
  function unionBoard(){var boards=boardRects(),r=boards[0].slice();for(var i=1;i<boards.length;i++){r[0]=Math.min(r[0],boards[i][0]);r[1]=Math.min(r[1],boards[i][1]);r[2]=Math.max(r[2],boards[i][2]);r[3]=Math.max(r[3],boards[i][3]);}return r;}
  function path(item){var parts=[];while(item&&item.typename!=="Document"){parts.unshift(String(item.name||"(未命名图层)"));item=item.parent;}return parts.join(" / ");}
  function locked(item){while(item&&item.typename!=="Document"){if(item.locked)return true;item=item.parent;}return false;}
  function effectiveVisible(layer){while(layer&&layer.typename==="Layer"){if(!layer.visible)return false;layer=layer.parent;}return true;}
  var count=0,characters=0;
  function collect(root,route,out,graphics,issues){
    require(route.length<40,"图层层级超过安全上限。");
    for(var i=0;i<root.pageItems.length;i++){
      var item=root.pageItems[i];if(item.parent!==root)continue;require(++count<=50000,"项目对象数量超过本地安全上限。");
      if(item.typename==="TextFrame"){
        if(!String(item.contents).length)continue;
        characters+=String(item.contents).length;require(characters<=200000,"文字数量超过单次安全上限，请分开项目处理。");
        out.push({item:item,route:route.concat([0,i])});
      }else if(item.typename==="GroupItem")collect(item,route.concat([0,i]),out,graphics,issues);
      else try{graphics.push({id:identity(item),rect:rect(item)});}catch(_){}
    }
    if(root.typename==="Layer")for(var j=0;j<root.layers.length;j++){
      if(language(root.layers[j])){issues.push("语言图层中嵌套了其他语言图层，请改为同级语言图层。");continue;}
      collect(root.layers[j],route.concat([1,j]),out,graphics,issues);
    }
  }
  function resolve(root,route){for(var i=0;i<route.length;i+=2){require(i+1<route.length,"文字层级路径无效。");root=route[i]===0?root.pageItems[route[i+1]]:root.layers[route[i+1]];}return root;}
  var attributeNames=["size","autoLeading","leading","tracking","horizontalScale","verticalScale","baselineShift","rotation","strokeWeight","overprintFill","overprintStroke","underline","strikeThrough","noBreak","italics","ligature","contextualLigature","discretionaryLigature","stylisticAlternates","fractions","ordinals","swash","titling","connectionForms","figureStyle","capitalization","kerningMethod","language","baselinePosition"];
  var paragraphNames=["justification","autoLeadingAmount","firstLineIndent","leftIndent","rightIndent","spaceBefore","spaceAfter","hyphenation"];
  function colorInfo(color){
    if(!color)return null;var value={type:color.typename};
    if(color.typename==="RGBColor")value.values=[color.red,color.green,color.blue];
    else if(color.typename==="CMYKColor")value.values=[color.cyan,color.magenta,color.yellow,color.black];
    else if(color.typename==="GrayColor")value.values=[color.gray];
    else if(color.typename==="SpotColor"){value.name=color.spot.name;value.tint=color.tint;}
    else if(color.typename!=="NoColor")throw new Error("文字包含暂不支持的渐变或图案颜色。");
    return value;
  }
  function readStyle(a){var value={font:a.textFont.name,fill:colorInfo(a.fillColor),stroke:colorInfo(a.strokeColor)};for(var i=0;i<attributeNames.length;i++){var k=attributeNames[i];try{var v=a[k];if(v!==undefined)value[k]=v;}catch(_){}}if(value.stroke&&value.stroke.type==="NoColor")value.strokeWeight=0;return value;}
  function paragraph(t){var result=[];for(var i=0;i<t.paragraphs.length;i++){var a=t.paragraphs[i].paragraphAttributes,row={};for(var j=0;j<paragraphNames.length;j++){var k=paragraphNames[j];try{if(a[k]!==undefined)row[k]=a[k];}catch(_){}}result.push(row);}return result;}
  function styleData(t){
    var text=String(t.contents),runs=[],styles=[],signatures=[],offset=0;
    require(text.length<=20000,"单个文字对象超过 20000 字符，请拆分。");
    for(var c=0;c<t.characters.length;c++){
      var character=t.characters[c],part=String(character.contents),style=readStyle(character.characterAttributes),signature=stringify(style),id=-1;
      for(var k=0;k<signatures.length;k++)if(signatures[k]===signature){id=k;break;}
      if(id<0){id=styles.length;styles.push(style);signatures.push(signature);}
      var previous=runs.length?runs[runs.length-1]:null;
      if(previous&&previous.id==="s"+id){previous.end+=part.length;previous.text+=part;}else runs.push({id:"s"+id,start:offset,end:offset+part.length,text:part});
      offset+=part.length;
    }
    require(offset===text.length&&runs.length<=256,"文字样式片段无法可靠读取。");
    return {runs:runs,styles:styles};
  }
  function matrix(t){var m=t.matrix;return [m.mValueA,m.mValueB,m.mValueC,m.mValueD,m.mValueTX,m.mValueTY];}
  function textInfo(t,route){
    var name=String(t.name||String(t.contents).slice(0,60)),style=styleData(t),a=t.characters[0].characterAttributes,b=rect(t),frame=null,anchor=[];
    if(t.kind===TextType.AREATEXT)frame={x:b[0],y:b[1],width:t.textPath.width,height:t.textPath.height};
    else if(t.kind===TextType.POINTTEXT)anchor=[t.anchor[0],-t.anchor[1]];
    var paragraphs=paragraph(t),fingerprint=stringify({styles:style.styles,runs:style.runs,paragraphs:paragraphs,orientation:String(t.orientation)});
    return {id:identity(t),name:name,text:String(t.contents),indexPath:route,rect:b,font:a.textFont.name,size:a.size,alignment:String(t.paragraphs[0].paragraphAttributes.justification),position:anchor,frame:frame,leading:a.leading||null,tracking:a.tracking||0,textKind:String(t.kind),typographyFingerprint:fingerprint,transform:matrix(t),mixed:style.styles.length>1,styleRuns:style.runs,missingFont:false,locked:locked(t)};
  }
  function scanGroup(layer,parentId){
    var found=[],graphics=[],issues=[];collect(layer,[],found,graphics,issues);var texts=[];
    for(var i=0;i<found.length;i++){
      var entry=found[i],t=entry.item,name=String(t.name||String(t.contents).slice(0,60));
      if(t.kind!==TextType.POINTTEXT&&t.kind!==TextType.AREATEXT){issues.push(name+"：路径文字暂不支持，请改为点文字或区域文本。");continue;}
      if(t.story.textFrames.length>1){issues.push(name+"：串接区域文本暂不支持，请解除串接。");continue;}
      try{var info=textInfo(t,entry.route);texts.push(info);if(info.locked)issues.push(name+"：图层已锁定。");}
      catch(error){issues.push(name+"：文字或字体读取失败："+error.message);}
    }
    if(locked(layer))issues.push("语言图层或其父级已锁定。");
    return {id:identity(layer),name:String(layer.name),path:path(layer),language:language(layer),parentId:parentId,boardId:parentId,visible:!!layer.visible,texts:texts,graphics:graphics,issues:issues,artboards:boardRects()};
  }
  function documentScan(options){
    var boards=[],selected=options.groupIds||[],allowed=options.languages||known.split("|"),bounds=unionBoard();
    function visit(parent){
      var groups=[],parentId=parent===doc?documentId:identity(parent);
      for(var i=0;i<parent.layers.length;i++){
        var layer=parent.layers[i],lang=language(layer);
        if(lang&&includes(allowed,lang)){
          // Existing siblings need identity/visibility, not expensive typography.
          if(selected.length&&!includes(selected,identity(layer)))groups.push({id:identity(layer),name:layer.name,path:path(layer),language:lang,parentId:parentId,boardId:parentId,visible:layer.visible,texts:[],graphics:[],issues:[]});
          else if(lang!=="EN"&&!options.includeTargets)groups.push({id:identity(layer),name:layer.name,path:path(layer),language:lang,parentId:parentId,boardId:parentId,visible:layer.visible,texts:[],graphics:[],issues:[]});
          else groups.push(scanGroup(layer,parentId));
        }
        if(!lang)visit(layer);
      }
      if(groups.length)boards.push({id:parentId,name:parent===doc?"项目顶层（"+doc.artboards.length+" 个画板）":path(parent),rect:bounds.slice(),groups:groups});
    }
    visit(doc);return {ok:true,app:"AI",adobeVersion:String(app.version),documentId:documentId,document:String(doc.name),path:documentPath,boards:boards};
  }
  function sameText(original,current){
    require(original.text===current.text&&original.textKind===current.textKind&&original.typographyFingerprint===current.typographyFingerprint&&sameArray(original.rect,current.rect)&&sameArray(original.transform,current.transform)&&sameArray(original.position,current.position)&&stringify(original.frame)===stringify(current.frame),"图层文案或排版已变化，请重新扫描。");
  }
  function duplicateItems(from,to){
    var n=from.pageItems.length;for(var i=n-1;i>=0;i--)if(from.pageItems[i].parent===from){var item=from.pageItems[i],bounds=item.geometricBounds,copy=item.duplicate(to,ElementPlacement.PLACEATBEGINNING),after=copy.geometricBounds;copy.translate(bounds[0]-after[0],bounds[1]-after[1]);}
    for(var j=from.layers.length-1;j>=0;j--){var child=to.layers.add();child.name=from.layers[j].name;duplicateItems(from.layers[j],child);child.visible=from.layers[j].visible;child.locked=from.layers[j].locked;}
  }
  function colorFrom(info){
    if(info.type==="NoColor")return new NoColor();
    if(info.type==="SpotColor"){var spot=new SpotColor();spot.spot=doc.spots.getByName(info.name);spot.tint=info.tint;return spot;}
    var c;if(info.type==="RGBColor"){c=new RGBColor();c.red=info.values[0];c.green=info.values[1];c.blue=info.values[2];}
    else if(info.type==="CMYKColor"){c=new CMYKColor();c.cyan=info.values[0];c.magenta=info.values[1];c.yellow=info.values[2];c.black=info.values[3];}
    else {c=new GrayColor();c.gray=info.values[0];}return c;
  }
  function applyStyle(a,style,factor){
    a.textFont=app.textFonts.getByName(style.font);a.fillColor=colorFrom(style.fill);a.strokeColor=colorFrom(style.stroke);
    for(var i=0;i<attributeNames.length;i++){var key=attributeNames[i];if(style[key]===undefined)continue;
      var value=style[key];if(key==="size"||key==="leading"||key==="baselineShift")value*=factor;
      if(key==="strokeWeight"&&style.stroke&&style.stroke.type==="NoColor")value=0;
      a[key]=value;
    }
  }
  function applySegments(frame,styles,segments,factor){
    if(styles.length===1){applyStyle(frame.textRange.characterAttributes,styles[0],factor);return;}
    var offset=0,boundaries=null;
    if(frame.characters.length!==String(frame.contents).length){boundaries={"$0":0};var position=0;for(var c=0;c<frame.characters.length;c++){position+=String(frame.characters[c].contents).length;boundaries["$"+position]=c+1;}}
    for(var i=0;i<segments.length;i++){
      var segment=segments[i],style=styles[Number(segment.styleId.slice(1))];require(style,"译文样式编号无效。");
      var start=boundaries?boundaries["$"+offset]:offset,end=boundaries?boundaries["$"+(offset+segment.text.length)]:offset+segment.text.length;
      require(start!==undefined&&end!==undefined,"样式片段截断了 Unicode 字符。");
      var range=frame.textRange;range.start=start;range.end=end;applyStyle(range.characterAttributes,style,factor);offset+=segment.text.length;
    }
    require(offset===String(frame.contents).length,"译文样式片段不完整。");
  }
  function verifyStyles(frame,expected,segments,factor){
    var actual=styleData(frame),runIndex=0,segmentStart=0;
    for(var s=0;s<segments.length;s++){
      var segment=segments[s],wanted=expected[Number(segment.styleId.slice(1))],end=segmentStart+segment.text.length;
      while(runIndex<actual.runs.length&&actual.runs[runIndex].start<end){
        var run=actual.runs[runIndex],style=actual.styles[Number(run.id.slice(1))];
        require(wanted.font===style.font&&stringify(wanted.fill)===stringify(style.fill)&&stringify(wanted.stroke)===stringify(style.stroke),"对应单词的字体或颜色意外变化。");
        for(var k=0;k<attributeNames.length;k++){var key=attributeNames[k];if(wanted[key]===undefined)continue;var value=wanted[key];if(key==="size"||key==="leading"||key==="baselineShift")value*=factor;
          require(typeof value==="number"?near(value,style[key]):String(value)===String(style[key]),"对应单词的文字属性意外变化："+key);
        }
        if(run.end<=end)runIndex++;else break;
      }
      segmentStart=end;
    }
  }
  function complete(frame){var value="";require(frame.lines.length<10000,"排版行数异常。");for(var l=0;l<frame.lines.length;l++)value+=String(frame.lines[l].contents);return value.replace(/[\r\n]/g,"")===String(frame.contents).replace(/[\r\n]/g,"");}
  function fit(frame,styles,segments){
    var factor=1,measurements=1;if(complete(frame))return {scale:1,measurements:measurements,complete:true};
    applySegments(frame,styles,segments,0.75);measurements++;if(!complete(frame))return {scale:0.75,measurements:measurements,complete:false};
    var low=0.75,high=1;
    while(measurements<7){var mid=(low+high)/2;applySegments(frame,styles,segments,mid);measurements++;if(complete(frame))low=mid;else high=mid;}
    applySegments(frame,styles,segments,low);measurements++;return {scale:low,measurements:measurements,complete:complete(frame)};
  }
  function inside(bounds,board){return bounds[0]>=board[0]-0.01&&bounds[1]>=board[1]-0.01&&bounds[2]<=board[2]+0.01&&bounds[3]<=board[3]+0.01;}
  function pointWrapText(text,limit){
    // Replace only ordinary breakable whitespace, never split words, NBSP,
    // explicit paragraphs or UTF-16 characters. Offsets/styles remain stable.
    var chars=text.split(""),start=0,last=-1;
    for(var i=0;i<chars.length;i++){
      if(chars[i]==="\r"||chars[i]==="\n"){start=i+1;last=-1;continue;}
      if(chars[i]===" "||chars[i]==="\t")last=i;
      if(i-start>=limit&&last>=start&&last<chars.length-1){chars[last]="\r";start=last+1;last=-1;i=start-1;}
    }
    return chars.join("");
  }
  function centeredPointAxis(frame,paragraphs,sourceBounds){
    if(frame.kind!==TextType.POINTTEXT||frame.orientation!==TextOrientation.HORIZONTAL||!paragraphs.length)return null;
    var m=matrix(frame);
    if(!near(m[1],0)||!near(m[2],0))return null;
    for(var p=0;p<paragraphs.length;p++)if(paragraphs[p].justification!==Justification.CENTER)return null;
    return (sourceBounds[0]+sourceBounds[2])/2;
  }
  function alignPointCenter(frame,axis){
    if(typeof axis!=="number")return;
    var bounds=rect(frame),dx=axis-(bounds[0]+bounds[2])/2;
    if(!near(dx,0))frame.translate(dx,0);
  }
  function wrapPoint(frame,styles,segments,paragraphs,board,centerAxis){
    var original=String(frame.contents),r=rect(frame),m=matrix(frame);
    if(r[0]>=board[0]-0.01&&r[2]<=board[2]+0.01)return segments;
    // Rotated/sheared/vertical and mixed paragraph layouts require manual care.
    if(!near(m[1],0)||!near(m[2],0)||frame.orientation!==TextOrientation.HORIZONTAL)return segments;
    for(var p=1;p<paragraphs.length;p++)if(stringify(paragraphs[p])!==stringify(paragraphs[0]))return segments;
    function write(text){
      frame.contents=text;
      for(var p=0;p<frame.paragraphs.length;p++){if(!frame.paragraphs[p].characters.length)continue;for(var k=0;k<paragraphNames.length;k++){var name=paragraphNames[k];if(paragraphs[0][name]!==undefined)frame.paragraphs[p].paragraphAttributes[name]=paragraphs[0][name];}}
      var next=[],offset=0;for(var i=0;i<segments.length;i++){next.push({styleId:segments[i].styleId,text:text.substr(offset,segments[i].text.length)});offset+=segments[i].text.length;}
      applySegments(frame,styles,next,1);alignPointCenter(frame,centerAxis);return next;
    }
    var low=1,high=Math.min(original.length,4096),best="",attempt=0;
    while(low<=high&&attempt++<13){
      var mid=Math.floor((low+high)/2),candidate=pointWrapText(original,mid);write(candidate);r=rect(frame);
      if(r[0]>=board[0]-0.01&&r[2]<=board[2]+0.01){best=candidate;low=mid+1;}else high=mid-1;
    }
    return write(best||original);
  }
  function overlaps(a,b){return Math.min(a[2],b[2])-Math.max(a[0],b[0])>1&&Math.min(a[3],b[3])-Math.max(a[1],b[1])>1;}
  function quickInventory(dimensions){
    var entries=[];
    function visit(parent){for(var i=0;i<parent.layers.length;i++){
      var layer=parent.layers[i],match=null;
      for(var d=0;d<dimensions.length;d++){var token=nivoLanguageToken(layer.name,dimensions[d].tokens);if(token)match={dimension:dimensions[d].id,token:token};}
      if(match)entries.push({id:identity(layer),name:String(layer.name),path:path(layer),parentId:parent===doc?documentId:identity(parent),dimension:match.dimension,token:match.token});
      visit(layer);
    }}visit(doc);return entries;
  }
  if(operation==="quickScan"){
    var dimensions=payload.dimensions,entries=quickInventory(dimensions),result={ok:true,app:"AI",document:doc.name,documentId:documentId,dimensions:{},dimensionOrder:[],duplicateCount:0,unmatched:[],layerCount:0,presetSignature:stringify(dimensions)};
    function layerCount(parent){for(var i=0;i<parent.layers.length;i++){result.layerCount++;layerCount(parent.layers[i]);}}layerCount(doc);
    for(var d=0;d<dimensions.length;d++){
      var input=dimensions[d],out={id:input.id,name:input.name,tokens:input.tokens,mode:"layers",counts:{},visibleCounts:{},hiddenParentCounts:{},artboardsByToken:{},targetsByToken:{},artboardEntriesByToken:{},duplicatesByToken:{},current:""},parents={};
      result.dimensionOrder.push(input.id);result.dimensions[input.id]=out;
      for(var e=0;e<entries.length;e++){
        var entry=entries[e];if(entry.dimension!==input.id)continue;var layer=byId(entry.id),token=entry.token,label=layer.parent===doc?"项目顶层":path(layer.parent);
        out.counts[token]=(out.counts[token]||0)+1;if(effectiveVisible(layer))out.visibleCounts[token]=(out.visibleCounts[token]||0)+1;
        if(layer.parent!==doc&&!effectiveVisible(layer.parent))out.hiddenParentCounts[token]=(out.hiddenParentCounts[token]||0)+1;
        if(!out.targetsByToken[token]){out.targetsByToken[token]=[];out.artboardsByToken[token]=[];out.artboardEntriesByToken[token]=[];}
        out.targetsByToken[token].push({id:entry.id,name:entry.name,type:"layer",artboard:label,scopeKey:String(entry.parentId),visible:layer.visible});
        if(!includes(out.artboardsByToken[token],label))out.artboardsByToken[token].push(label);
        var key=token+":"+entry.parentId;if(!parents[key]){parents[key]={key:String(entry.parentId),artboard:label,count:0};out.artboardEntriesByToken[token].push(parents[key]);}parents[key].count++;
      }
      var visible=[];for(var t in out.counts)if(out.counts.hasOwnProperty(t)){if(out.visibleCounts[t])visible.push(t);var rows=out.artboardEntriesByToken[t];for(var r=0;r<rows.length;r++)if(rows[r].count>1){if(!out.duplicatesByToken[t])out.duplicatesByToken[t]=[];out.duplicatesByToken[t].push({artboard:rows[r].artboard,count:rows[r].count});result.duplicateCount+=rows[r].count-1;}}
      if(visible.length===1)out.current=visible[0];
    }
    registry.quick={documentKey:documentKey,documentId:documentId,signature:result.presetSignature,dimensions:dimensions,entries:entries};return encoded(result);
  }
  if(operation==="quickSwitch"){
    var scan=payload.scanData,quick=registry.quick;
    require(quick&&quick.documentKey===documentKey&&scan&&scan.app==="AI"&&scan.documentId===documentId&&scan.presetSignature===quick.signature,"当前文档或预设已变化，请重新扫描。");
    require(stringify(quickInventory(quick.dimensions))===stringify(quick.entries),"图层结构或名称已变化，请重新扫描。");
    var chosen=null;for(var d=0;d<quick.dimensions.length;d++)if(quick.dimensions[d].id===payload.dimensionId)chosen=quick.dimensions[d];
    require(chosen&&includes(chosen.tokens,payload.target),"切换词条不在当前分类中。");
    var staged=[],found=false,changed=0,scopeKeys=payload.scopeKeys,available=[],affectedIds=[];
    if(scopeKeys!==undefined&&scopeKeys!==null){require(scopeKeys instanceof Array&&scopeKeys.length,"请至少勾选一个切换范围。");for(var e=0;e<quick.entries.length;e++){var entry=quick.entries[e];if(entry.dimension===chosen.id&&entry.token===payload.target&&includes(scopeKeys,String(entry.parentId)))available.push(String(entry.parentId));}require(available.length,"所选范围没有该词条，不会隐藏其他已有版本。");}
    for(var e=0;e<quick.entries.length;e++){var entry=quick.entries[e];if(entry.dimension!==chosen.id||(scopeKeys!==undefined&&scopeKeys!==null&&!includes(available,String(entry.parentId))))continue;var layer=byId(entry.id);require(layer&&!locked(layer),"目标图层或父级已锁定，无法切换。");staged.push({layer:layer,visible:layer.visible,next:entry.token===payload.target});affectedIds.push(entry.id);if(entry.token===payload.target)found=true;}
    require(found,"未找到目标语种图层，请重新扫描。");
    try{for(var s=0;s<staged.length;s++)if(staged[s].visible!==staged[s].next){staged[s].layer.visible=staged[s].next;changed++;}}
    catch(error){for(var s=0;s<staged.length;s++)staged[s].layer.visible=staged[s].visible;throw error;}
    return encoded({ok:true,dimensionId:chosen.id,current:payload.target,changed:changed,affectedIds:affectedIds});
  }
  if(operation==="context")return encoded({ok:true,app:"AI",documentId:documentId,path:documentPath,document:doc.name});
  if(operation==="scan")return encoded(documentScan(payload));
  require(payload.documentId===documentId,"当前 Illustrator 文档已切换，请重新扫描。");
  indexLayers(doc);
  if(payload.documentPath!==undefined)require(payload.documentPath===documentPath,"文档路径已变化，请重新扫描。");
  if(operation==="focus"){
    var item=byId(payload.layerId);require(item,"图层已不存在，请重新扫描。");
    // Focusing never changes visibility or unlocks a layer.
    if(item.typename==="Layer")doc.activeLayer=item;else {
      require(!locked(item),"文字已锁定，无法定位。");var owner=item.parent;while(owner&&owner.typename!=="Layer"&&owner.typename!=="Document")owner=owner.parent;
      if(owner&&owner.typename==="Layer")doc.activeLayer=owner;
      if(item.hidden||owner&&owner.typename==="Layer"&&!effectiveVisible(owner))return encoded({ok:true,message:"已定位到所属图层；该文字处于隐藏状态，请在快速切换显示对应语种后查看。"});
      doc.selection=null;try{item.selected=true;}catch(_){return encoded({ok:true,message:"已定位到所属图层；文字所在编组可能隐藏，请显示对应内容后查看。"});}
    }
    return encoded({ok:true});
  }
  require(operation==="execute","未知 Illustrator 多语种操作。");
  var source=byId(payload.source.id);require(source&&source.typename==="Layer"&&language(source)==="EN","EN 母版图层已不存在，请重新扫描。");
  var owner=source.parent,ownerId=owner===doc?documentId:identity(owner);
  require(ownerId===payload.source.parentId,"母版图层父级已变化，请重新扫描。");
  require(sameArray(unionBoard(),payload.boardRect)&&stringify(boardRects())===stringify(payload.source.artboards),"画板范围已变化，请重新扫描。");
  for(var s=0;s<owner.layers.length;s++)require(code(owner.layers[s])!==payload.language,"目标语种组已存在，请重新扫描。");
  count=0;characters=0;var current=scanGroup(source,ownerId);
  require(!current.issues.length,"母版包含无法处理的对象，请重新扫描。");
  require(current.texts.length===payload.source.texts.length,"图层文案或排版已变化，请重新扫描。");
  for(var t=0;t<current.texts.length;t++){require(current.texts[t].id===payload.source.texts[t].id,"图层身份已变化，请重新扫描。");sameText(payload.source.texts[t],current.texts[t]);}
  var target=null,oldLayer=doc.activeLayer,oldBoard=doc.artboards.getActiveArtboardIndex(),oldSelection=doc.selection;
  var output={ok:true,language:payload.language,board:payload.board,mode:"create",layers:[],issues:[]},rendered=[];
  try{
    target=owner.layers.add();target.name=payload.language;duplicateItems(source,target);
    for(var t=0;t<payload.bindings.length;t++){
      var binding=payload.bindings[t],original=payload.source.texts[t];require(binding.sourceId===original.id,"文字绑定顺序无效。");
      var sourceText=resolve(source,binding.indexPath),frame=resolve(target,binding.indexPath),nativeStyle=styleData(sourceText),originalBounds=rect(sourceText),before=textInfo(frame,binding.indexPath);
      var segments=binding.styleSegments||[{styleId:"s0",text:binding.text}],paragraphs=paragraph(sourceText);
      var centerAxis=centeredPointAxis(sourceText,paragraphs,originalBounds);
      var segmentText="";for(var q=0;q<segments.length;q++)segmentText+=segments[q].text;
      require(segmentText===binding.text,"译文样式片段与内容不一致。");
      frame.contents=binding.text;
      var uniformParagraphs=true;for(var p=1;p<paragraphs.length;p++)if(stringify(paragraphs[p])!==stringify(paragraphs[0]))uniformParagraphs=false;
      require(frame.paragraphs.length===paragraphs.length||uniformParagraphs,"译文段落数量与母版不同，无法保留各段排版。");
      for(var p=0;p<frame.paragraphs.length;p++){var originalParagraph=paragraphs[Math.min(p,paragraphs.length-1)];for(var k=0;k<paragraphNames.length;k++){var key=paragraphNames[k];if(originalParagraph[key]!==undefined)frame.paragraphs[p].paragraphAttributes[key]=originalParagraph[key];}}
      applySegments(frame,nativeStyle.styles,segments,1);
      alignPointCenter(frame,centerAxis);
      var fitted={scale:1,measurements:0,complete:true};if(frame.kind===TextType.AREATEXT)fitted=fit(frame,nativeStyle.styles,segments);
      var board=-1,boards=boardRects();
      for(var b=0;b<boards.length;b++){var center=[(originalBounds[0]+originalBounds[2])/2,(originalBounds[1]+originalBounds[3])/2];if(center[0]>=boards[b][0]&&center[0]<=boards[b][2]&&center[1]>=boards[b][1]&&center[1]<=boards[b][3]){board=b;break;}}
      if(frame.kind===TextType.POINTTEXT&&board>=0&&!inside(rect(frame),boards[board]))segments=wrapPoint(frame,nativeStyle.styles,segments,paragraphs,boards[board],centerAxis);
      var after=textInfo(frame,binding.indexPath);
      verifyStyles(frame,nativeStyle.styles,segments,fitted.scale);
      var positionOk=centerAxis===null?sameArray(after.transform,before.transform)&&sameArray(after.position,before.position):
        sameArray(after.transform.slice(0,4),before.transform.slice(0,4))&&near(after.position[1],before.position[1])&&Math.abs((after.rect[0]+after.rect[2])/2-centerAxis)<0.01;
      require(after.alignment===before.alignment&&positionOk&&stringify(after.frame)===stringify(before.frame),"定位、对齐或文本框意外变化。");
      if(nativeStyle.styles.length===1){require(after.font===before.font&&near(after.size,before.size*fitted.scale),"字体或字号意外变化。");}
      var targetId=identity(frame),bounds=rect(frame);
      if(!fitted.complete)output.issues.push({layerId:targetId,message:"区域文本已缩至 75%，仍有裁切；请扩大文本区域或人工调整。"});
      if(board>=0&&!inside(bounds,boards[board]))output.issues.push({layerId:targetId,message:"译文仍超出画板“"+doc.artboards[board].name+"”；可能存在过长单词、底部空间不足或旋转文字。已保留字号与定位，请人工调整。"});
      rendered.push({id:targetId,bounds:bounds,original:originalBounds});
      output.layers.push({sourceId:original.id,targetId:targetId,region:binding.region,fontScale:fitted.scale,fitMeasurements:fitted.measurements});
    }
    for(var a=0;a<rendered.length;a++)for(var b=a+1;b<rendered.length;b++)if(overlaps(rendered[a].bounds,rendered[b].bounds)&&!overlaps(rendered[a].original,rendered[b].original))output.issues.push({layerId:rendered[a].id,message:"译文与相邻文字出现新增重叠；未自动移动文字。"});
    for(var a=0;a<rendered.length;a++)for(var g=0;g<payload.source.graphics.length;g++)if(overlaps(rendered[a].bounds,payload.source.graphics[g].rect)&&!overlaps(rendered[a].original,payload.source.graphics[g].rect))output.issues.push({layerId:rendered[a].id,message:"译文与语言图层内图形出现新增重叠；未自动移动文字。"});
    target.visible=false;output.groupId=identity(target);
  }catch(error){
    if(target)try{target.locked=false;target.remove();}catch(rollback){throw new Error("生成失败且回滚失败，请停止并检查当前文档："+error.message);}
    throw new Error("生成失败，已回滚该语种图层："+error.message+"（脚本行 "+(error.line||0)+"）");
  }finally{try{doc.activeLayer=oldLayer;doc.artboards.setActiveArtboardIndex(oldBoard);doc.selection=oldSelection;}catch(_) {}}
  return encoded(output);
}catch(error){return encoded({ok:false,message:String(error.message)+" [NIVO_SCRIPT app=AI version="+String(app.version)+" operation="+operation+" line="+(error.line||0)+"]",line:error.line||0});}
