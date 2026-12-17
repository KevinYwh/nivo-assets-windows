// Executed inside Photoshop; shared by scan, preflight and per-group commits.
try {
  if (!app.documents.length) throw new Error("Photoshop 没有打开文档。");
  var doc = app.activeDocument, s2t = stringIDToTypeID;
  if(operation==="context") {var contextPath="";try{contextPath=doc.fullName.fsName;}catch(_){}return encoded({ok:true,documentId:doc.id,path:contextPath,document:doc.name});}
  function descriptor(id) {
    var ref = new ActionReference(); ref.putIdentifier(s2t("layer"), id);
    return executeActionGet(ref);
  }
  function descriptorNumber(value,key){
    var id=s2t(key);if(!value.hasKey(id))throw new Error("画板边界缺少字段："+key);
    var type=value.getType(id),number;
    if(type===DescValueType.UNITDOUBLE)number=value.getUnitDoubleValue(id);
    else if(type===DescValueType.DOUBLETYPE)number=value.getDouble(id);
    else if(type===DescValueType.INTEGERTYPE)number=value.getInteger(id);
    else throw new Error("画板边界字段类型不受支持："+key);
    if(!isFinite(number))throw new Error("画板边界字段不是有效数字："+key);
    return number;
  }
  function readArtboardRect(layerDescriptor){
    var a=layerDescriptor.getObjectValue(s2t("artboard")).getObjectValue(s2t("artboardRect"));
    return [descriptorNumber(a,"left"),descriptorNumber(a,"top"),descriptorNumber(a,"right"),descriptorNumber(a,"bottom")];
  }
  function isNativeArtboard(value){
    // PS 2019 can expose a zero artboard object on ordinary LayerSets.
    // Presence of that object alone does not make EN (or its children) a board.
    if(value.hasKey(s2t("artboardEnabled")))return value.getBoolean(s2t("artboardEnabled"));
    return value.hasKey(s2t("artboard"));
  }
  function rect(layer) {
    var b = layer.bounds;
    return [b[0].as("px"), b[1].as("px"), b[2].as("px"), b[3].as("px")];
  }
  function optionalTextNumber(text, property, unit) {
    // Mixed/default text settings need not have a DOM scalar value. These
    // fields are informational only; never invent or write a replacement.
    try {var value=text[property];return unit ? value.as(unit) : Number(value);}
    catch (_) {return null;}
  }
  var layerIndex={};
  function find(container, id) {
    if(layerIndex["$"+id])return layerIndex["$"+id];
    // Stop as soon as the requested branch is found. Eagerly enumerating every
    // layer for a one-group commit is slower than a short local search.
    for(var i=0;i<container.layers.length;i++){
      var item=container.layers[i],itemId=item.id;layerIndex["$"+itemId]=item;
      if(itemId===id)return item;
      if(item.typename==="LayerSet"){var found=find(item,id);if(found)return found;}
    }
    return null;
  }
  var installed = null;
  var sceneCache={};
  if(operation==="focus") {if(doc.id!==payload.documentId)throw new Error("当前文档已切换，请重新扫描。");var focus=find(doc,payload.layerId);if(!focus)throw new Error("图层已不存在。");doc.activeLayer=focus;return encoded({ok:true});}
  function commonScene(boardId) {
    var cacheKey="$"+boardId;if(sceneCache[cacheKey])return sceneCache[cacheKey];
    var root=boardId ? find(doc,boardId) : doc, result=[];
    var languages="|EN|DE|FR|IT|ES|NL|PT|PL|JA|KO|ZH|AR|TR|SV|DA|FI|NO|CS|RO|HU|EL|UK|RU|";
    function visit(parent) {
      for(var ci=0;ci<parent.layers.length;ci++) {
        var item=parent.layers[ci];if(!item.visible)continue;
        if(item.typename==="LayerSet") {
          var code=String(item.name).replace(/^\s+|\s+$/g,"").toUpperCase();
          if(languages.indexOf("|"+code+"|")>=0 || /^[A-Z]{2}-[A-Z]{2}$/.test(code))continue;
          visit(item);
        } else {try{var bounds=rect(item);if(bounds[2]>bounds[0]&&bounds[3]>bounds[1])result.push({id:item.id,rect:bounds});}catch(_) {}}
      }
    }
    if(root)visit(root);sceneCache[cacheKey]=result;return result;
  }
  var fontKey=String(app.version)+":"+app.fonts.length;
  var supplied=payload.validationCache;
  function loadFonts(){if(installed)return;installed={};for(var fi=0;fi<app.fonts.length;fi++)installed[String(app.fonts[fi].postScriptName)]=true;}
  function historyToken() {
    try {var ref=new ActionReference();ref.putEnumerated(charIDToTypeID("HstS"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt"));var state=executeActionGet(ref);return state.hasKey(s2t("ID"))?state.getInteger(s2t("ID")):null;}catch(_){return null;}
  }
  var currentToken=historyToken(),validation=supplied || $.global.__nivoValidation,validationHits=0;
  // Native IDs, not DOM-wrapper identity, names or history counts. Any external
  // edit/undo invalidates the cache. Only our own completed language writes
  // advance its token; they never modify the master or shared scene.
  if(operation==="scan" || currentToken===null || !validation || !validation.signatures || validation.docId!==doc.id || validation.history!==currentToken || validation.fontKey!==fontKey)
    validation={docId:doc.id,history:currentToken,fontKey:fontKey,signatures:{}};
  var includeGeometry=operation!=="scan" || payload.includeGeometry || (payload.groupIds && payload.groupIds.length);
  function compactStyle(value) {
    var a=2166136261,b=5381;
    for(var i=0;i<value.length;i++){var code=value.charCodeAt(i);a=((a^code)*16777619)>>>0;b=(((b<<5)+b)^code)>>>0;}
    return value.length+":"+a.toString(16)+":"+b.toString(16);
  }
  function visualStyle(style) {
    // Photoshop adds different layout metadata around line breaks. Compare
    // actual typography, not the entire binary descriptor, for mixed styles.
    var keys = ["fontPostScriptName","size","impliedFontSize","leading","tracking","horizontalScale","verticalScale","baselineShift","syntheticBold","syntheticItalic","underline","strikethrough","color"], values=[];
    // Photoshop materializes these documented neutral values after replacing
    // contents. Absence versus an explicit neutral value isn't mixed styling.
    var neutral={tracking:"0",horizontalScale:"100",verticalScale:"100",baselineShift:"0",syntheticBold:"false",syntheticItalic:"false",underline:String(s2t("underlineOff")),strikethrough:String(s2t("strikethroughOff"))};
    for (var k=0;k<keys.length;k++) {
      var id=s2t(keys[k]); if (!style.hasKey(id)) {values.push(keys[k]+":"+(neutral[keys[k]]===undefined?"default":neutral[keys[k]]));continue;}
      var type=style.getType(id), value="";
      if(type===DescValueType.STRINGTYPE)value=style.getString(id);
      else if(type===DescValueType.UNITDOUBLE)value=String(style.getUnitDoubleValue(id));
      else if(type===DescValueType.DOUBLETYPE)value=String(style.getDouble(id));
      else if(type===DescValueType.INTEGERTYPE)value=String(style.getInteger(id));
      else if(type===DescValueType.BOOLEANTYPE)value=String(style.getBoolean(id));
      else if(type===DescValueType.ENUMERATEDTYPE)value=String(style.getEnumerationValue(id));
      else if(type===DescValueType.OBJECTTYPE)value=style.getObjectValue(id).toStream();
      values.push(keys[k]+":"+value);
    }
    return values.join("|");
  }
  function transformValue(textDescriptor) {
    if(!textDescriptor.hasKey || !textDescriptor.hasKey(s2t("transform")))return null;
    var value=textDescriptor.getObjectValue(s2t("transform")), keys=["xx","xy","yx","yy","tx","ty"], result=[];
    for(var i=0;i<keys.length;i++)result.push(value.hasKey(s2t(keys[i]))?value.getDouble(s2t(keys[i])):null);
    return result;
  }
  function sameVisualStyle(a,b) {
    if(a===b)return true;
    var left=a.split("|"),right=b.split("|"),numeric={size:true,impliedFontSize:true,leading:true,tracking:true,horizontalScale:true,verticalScale:true,baselineShift:true};
    if(left.length!==right.length)return false;
    for(var i=0;i<left.length;i++){
      if(left[i]===right[i])continue;
      var edge=left[i].indexOf(":"),key=left[i].substring(0,edge);
      if(!numeric[key]||right[i].substring(0,edge+1)!==key+":")return false;
      var av=left[i].substring(edge+1),bv=right[i].substring(edge+1);
      // Native text descriptors quantize floating point values on writes.
      // Compare numbers, not rounded strings; never normalize fonts/colours.
      var number=/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
      if(!number.test(av)||!number.test(bv)||!isFinite(Number(av))||!isFinite(Number(bv)))return false;
      if(Math.abs(Number(av)-Number(bv))>0.001)return false;
    }
    return true;
  }
  function sameTransform(before, after) {
    var identity=[1,0,0,1,0,0];
    for(var i=0;i<identity.length;i++) {
      var a=before && before[i]!==null ? before[i] : identity[i];
      var b=after && after[i]!==null ? after[i] : identity[i];
      if(Math.abs(a-b)>0.000001)return false;
    }
    return true;
  }
  function canonicalTypography(textDescriptor, contents) {
    // Compare effective styles, not character offsets or the synthetic final
    // paragraph run. Neutral defaults are canonicalized by visualStyle.
    var runs=textDescriptor.getList(s2t("textStyleRange")), values=[];
    for(var i=0;i<runs.count;i++) {
      var run=runs.getObjectValue(i);
      if(run.getInteger(s2t("from"))>=String(contents).length)continue;
      var value=visualStyle(run.getObjectValue(s2t("textStyle"))), found=false;
      for(var j=0;j<values.length;j++)if(values[j]===value)found=true;
      if(!found)values.push(value);
    }
    values.sort();return values.join("\n");
  }
  function styledRuns(textDescriptor,contents) {
    var ranges=textDescriptor.getList(s2t("textStyleRange")),edges=[0,String(contents).length],records=[],styles=[],descriptors={},result=[];
    for(var i=0;i<ranges.count;i++){
      var range=ranges.getObjectValue(i),start=Math.max(0,range.getInteger(s2t("from"))),end=Math.min(String(contents).length,range.getInteger(s2t("to")));
      if(end<=start)continue;
      var style=range.getObjectValue(s2t("textStyle"));edges.push(start);edges.push(end);records.push({start:start,end:end,style:style,value:visualStyle(style)});
    }
    edges.sort(function(a,b){return a-b;});
    for(var e=0;e<edges.length-1;e++){
      var a=edges[e],b=edges[e+1],record=null;if(a===b)continue;
      for(var r=0;r<records.length;r++)if(records[r].start<=a&&records[r].end>=b)record=records[r];
      if(!record)throw new Error("文字样式范围不完整");
      var index=-1;for(var n=0;n<styles.length;n++)if(styles[n]===record.value)index=n;
      if(index<0){index=styles.length;styles.push(record.value);descriptors["s"+index]=record.style;}
      var id="s"+index,previous=result.length?result[result.length-1]:null;
      if(previous&&previous.id===id&&previous.end===a){previous.end=b;previous.text=String(contents).substring(previous.start,b);}
      else result.push({id:id,start:a,end:b,text:String(contents).substring(a,b)});
    }
    return {runs:result,styles:descriptors};
  }
  function groupInfo(group, boardId) {
    loadFonts();
    var names=[group.name], owner=group.parent;
    while(owner && owner !== doc){names.unshift(owner.name);owner=owner.parent;}
    var out = { id: group.id, name: group.name, language: String(group.name).toUpperCase(),
      path:names.join(" / "),
      parentId: group.parent === doc ? 0 : group.parent.id, boardId: boardId,
      visible: group.visible, texts: [], graphics: [], scene:includeGeometry?commonScene(boardId):[], issues: [] };
    function visit(container, path) {
      for (var i = 0; i < container.layers.length; i++) {
        var l = container.layers[i], p = path.concat([i]);
        if (l.typename === "LayerSet") { visit(l, p); continue; }
        if (l.kind !== LayerKind.TEXT) {
          if(!includeGeometry)continue;
          try {
            var gb = rect(l);
            if (gb[2] > gb[0] && gb[3] > gb[1]) out.graphics.push({id:l.id, rect:gb});
          } catch (graphicError) {out.issues.push(l.name + "：无法读取图形边界，请手动确认文字区域");}
          continue;
        }
        try {
        var t = l.textItem, d = descriptor(l.id), td = d.getObjectValue(s2t("textKey"));
        var styles = td.getList(s2t("textStyleRange")), style = null, mixed = false, styleData=[];
        for (var si = 0; si < styles.count; si++) {
          var run = styles.getObjectValue(si);
          if (run.getInteger(s2t("from")) >= String(t.contents).length) continue;
          var styleDescriptor=run.getObjectValue(s2t("textStyle")),currentStyle = visualStyle(styleDescriptor);
          styleData.push(run.getInteger(s2t("from"))+":"+run.getInteger(s2t("to"))+":"+(styleDescriptor.toStream?styleDescriptor.toStream():currentStyle));
          if (style !== null && style !== currentStyle) mixed = true;
          style = currentStyle;
        }
        // Fingerprint observable typography/layout, not opaque EngineData and
        // Photoshop's large regenerated text-engine caches.
        if(td.hasKey) {
          var lists=["paragraphStyleRange","kerningRange","textShape"];
          for(var li=0;li<lists.length;li++)if(td.hasKey(s2t(lists[li]))){var entries=td.getList(s2t(lists[li]));for(var ei=0;ei<entries.count;ei++)styleData.push(lists[li]+":"+entries.getObjectValue(ei).toStream());}
          if(td.hasKey(s2t("warp")))styleData.push(td.getObjectValue(s2t("warp")).toStream());
          var enums=["orientation","antiAlias","textGridding"];
          for(var ek=0;ek<enums.length;ek++)if(td.hasKey(s2t(enums[ek])))styleData.push(enums[ek]+":"+td.getEnumerationValue(s2t(enums[ek])));
        }
        var missing = !installed[String(t.font)];
        var entry = {id:l.id, name:l.name, text:String(t.contents), indexPath:p,
          rect:rect(l), font:String(t.font), size:t.size.as("pt"), leading:optionalTextNumber(t,"leading","pt"),
          tracking:optionalTextNumber(t,"tracking"), alignment:String(t.justification), textKind:String(t.kind),
          position:[t.position[0].as("px"), t.position[1].as("px")],
          frame:t.kind === TextType.PARAGRAPHTEXT ? {x:t.position[0].as("px"),y:t.position[1].as("px"),width:t.width.as("px"),height:t.height.as("px")} : null,
          styleFingerprint:compactStyle(styleData.join("|")), typographyFingerprint:style, transform:transformValue(td), visible:l.visible, locked:l.allLocked, mixed:mixed, missingFont:missing};
        if(mixed)entry.styleRuns=styledRuns(td,String(t.contents)).runs;
        out.texts.push(entry);
        if (mixed) out.issues.push(l.name + "：包含混合文字样式，需要手动处理");
        if (missing) out.issues.push(l.name + "：缺少字体 " + t.font);
        if (l.allLocked) out.issues.push(l.name + "：文字图层已锁定");
        if (!String(t.contents).replace(/\s/g, "")) out.issues.push(l.name + "：空文字图层");
        } catch (textError) {
          out.issues.push(l.name + "（图层 " + l.id + "）：无法读取文字或排版属性，请在 Photoshop 检查此图层后重新扫描。" + String(textError.message)+" [NIVO_SCRIPT app=PS version="+String(app.version)+" operation="+operation+" line="+(textError.line||0)+"]");
        }
      }
    }
    visit(group, []);
    if (group.allLocked) out.issues.push("语言组已锁定");
    if (!out.texts.length) out.issues.push("语言组没有外层可编辑文字；不展开智能对象内部文字");
    return out;
  }
  function getSnapshot(languages) {
    var boards = [], outside = {id:0, name:"画板外", rect:[0,0,doc.width.as("px"),doc.height.as("px")],groups:[]};
    var wantedParents={},ancestors={},limited=payload.groupIds && payload.groupIds.length;
    if(limited)for(var wi=0;wi<payload.groupIds.length;wi++){
      var selected=find(doc,payload.groupIds[wi]);if(!selected)throw new Error("母版图层已删除，请重新扫描。");
      var parent=selected.parent;wantedParents["$"+(parent===doc?0:parent.id)]=true;
      while(parent && parent!==doc){ancestors["$"+parent.id]=true;parent=parent.parent;}
    }
    function walk(container, board, languageParent) {
      for (var i = 0; i < container.layers.length; i++) {
        var l = container.layers[i]; if (l.typename !== "LayerSet") continue;
        if(limited && !wantedParents["$"+(container===doc?0:container.id)] && !ancestors["$"+l.id])continue;
        var d = descriptor(l.id), currentBoard = board;
        if (isNativeArtboard(d)) {
          currentBoard = {id:l.id,name:l.name,rect:readArtboardRect(d),groups:[]};
          boards.push(currentBoard);
        }
        var code = String(l.name).replace(/^\s+|\s+$/g, "").toUpperCase(), isLanguage = false;
        for (var j = 0; j < languages.length; j++) if (code === languages[j]) isLanguage = true;
        if (isLanguage && !languageParent && (!limited || wantedParents["$"+(l.parent===doc?0:l.parent.id)])) {
          var g = groupInfo(l,currentBoard.id); g.language = code; currentBoard.groups.push(g);
        }
        if(!isLanguage)walk(l,currentBoard,languageParent);
      }
    }
    walk(doc,outside,false);
    if (outside.groups.length) boards.push(outside);
    var path = ""; try { path = doc.fullName.fsName; } catch (_) {}
    return {ok:true,adobeVersion:String(app.version),documentId:doc.id,document:doc.name,path:path,boards:boards,_validation:validation};
  }
  if (operation === "scan") return encoded(getSnapshot(payload.languages));
  if (doc.id !== payload.documentId) throw new Error("当前文档已切换，请重新预检。");
  if (payload.preserveExisting && typeof payload.documentPath === "string") {
    var livePath="";try {livePath=doc.fullName.fsName;} catch (unsavedDocument) {}
    if (livePath!==payload.documentPath) throw new Error("文档路径已变化，请重新扫描。");
  }
  if (operation === "focus") {
    var focusLayer = find(doc,payload.layerId); if (!focusLayer) throw new Error("图层已不存在。");
    doc.activeLayer = focusLayer;
    return encoded({ok:true});
  }
  var source = find(doc,payload.source.id), target = payload.target ? find(doc,payload.target.id) : null;
  // A designer may add a language group after preflight. Translation mode is
  // create-only: never introduce a second group or overwrite that new work.
  if (payload.preserveExisting && !payload.target && source) {
    for (var siblingIndex=0;siblingIndex<source.parent.layerSets.length;siblingIndex++) {
      var sibling=source.parent.layerSets[siblingIndex];
      if (String(sibling.name).replace(/^\s+|\s+$/g, "").toUpperCase()===payload.language)
        throw new Error("目标语种组已存在，已保留；请重新扫描。");
    }
  }
  var liveBoard = payload.source.boardId ? find(doc,payload.source.boardId) : null;
  var liveRect = [0,0,doc.width.as("px"),doc.height.as("px")];
  if (liveBoard) {
    if(!isNativeArtboard(descriptor(liveBoard.id)))throw new Error("母版所属原生画板已变化，请重新扫描。");
    liveRect=readArtboardRect(descriptor(liveBoard.id));
  }
  if (stringify(liveRect)!==stringify(payload.boardRect)) throw new Error("画板范围已变化，请重新扫描。");
  function verify(actual, expected) {
    if (!actual) throw new Error("语言组已不存在，请重新扫描。");
    if(currentToken!==null && expected.signature && validation.signatures[String(actual.id)]===expected.signature){validationHits++;return;}
    var before=groupInfo(actual,expected.boardId);
    before.language = expected.language;
    var wanted = {};
    for (var key in expected) if (expected.hasOwnProperty(key) && key !== "signature") wanted[key] = expected[key];
    if (stringify(before) !== stringify(wanted)) throw new Error("图层文案或排版已变化，请重新扫描。");
    if(expected.signature)validation.signatures[String(actual.id)]=expected.signature;
  }
  verify(source,payload.source);
  if (payload.target) verify(target,payload.target);
  else {
    for (var sibling = 0; sibling < source.parent.layerSets.length; sibling++)
      if (String(source.parent.layerSets[sibling].name).toUpperCase() === payload.language)
        throw new Error("目标语种组已被创建，请重新扫描。");
  }
  var history = doc.activeHistoryState, oldLayer = doc.activeLayer, output = {ok:true,language:payload.language,board:payload.board,mode:payload.mode,issues:[],layers:[],metrics:{validationCacheHits:validationHits,pointFastPaths:0,wrapMeasurements:0}};
  var oldRuler = app.preferences.rulerUnits, oldDialogs = app.displayDialogs;
  function px(v) { return new UnitValue(v,"px"); }
  // Duplication must be checked against EN, not against the already duplicated
  // layer. Older Photoshop artboard builds may relocate a default duplicate.
  function smartObjectGeometry(item) {
    var d=descriptor(item.id);
    if(!d.hasKey(s2t("smartObjectMore")))return null;
    var more=d.getObjectValue(s2t("smartObjectMore")),keys=["transform","nonAffineTransform"],values=[],geometry="smartObject";
    if(!more.hasKey(s2t("transform")))return null;
    for(var k=0;k<keys.length;k++)if(more.hasKey(s2t(keys[k]))) {
      var list=more.getList(s2t(keys[k]));
      if(list.count!==8)throw new Error("智能对象变换四角数据无效，已回滚。");
      geometry+="/"+keys[k];
      for(var i=0;i<list.count;i++) {
        var type=list.getType(i),value;
        if(type===DescValueType.DOUBLETYPE)value=list.getDouble(i);
        else if(type===DescValueType.INTEGERTYPE)value=list.getInteger(i);
        else if(type===DescValueType.UNITDOUBLE)value=list.getUnitDoubleValue(i);
        else throw new Error("智能对象变换坐标类型无效，已回滚。");
        if(!isFinite(value))throw new Error("智能对象变换坐标无效，已回滚。");
        values.push(value);
      }
    }
    return {geometry:geometry,values:values};
  }
  function duplicateGeometry(layer) {
    var entries=[];
    function visit(item,path) {
      if(item.typename==="LayerSet") {
        for(var i=0;i<item.layers.length;i++)visit(item.layers[i],path.concat([i]));
      } else if(item.kind===LayerKind.TEXT) {
        entries.push({path:path,id:item.id,text:true,geometry:"textAnchor",values:[item.textItem.position[0].as("px"),item.textItem.position[1].as("px")]});
      } else {
        // Cached rendered bounds can change by a pixel when an old smart object
        // is duplicated/recomposed, without any change to its native geometry.
        var nativeGeometry=smartObjectGeometry(item);
        entries.push({path:path,id:item.id,text:false,geometry:nativeGeometry?nativeGeometry.geometry:"renderedBounds",values:nativeGeometry?nativeGeometry.values:rect(item)});
      }
    }
    visit(layer,[]);return entries;
  }
  function duplicateInPlace(original) {
    var expected=duplicateGeometry(original),copy=null;
    function inspect(item) {
      var actual=duplicateGeometry(item),dx=0,dy=0,uniform=true;
      if(actual.length!==expected.length)throw new Error("复制后的图层结构发生变化，已回滚。");
      for(var i=0;i<expected.length;i++) {
        var a=actual[i],e=expected[i];
        if(String(a.path)!==String(e.path)||a.text!==e.text||a.geometry!==e.geometry||a.values.length!==e.values.length)throw new Error("复制后的图层结构发生变化，已回滚。");
        if(i===0){dx=a.values[0]-e.values[0];dy=a.values[1]-e.values[1];}
        for(var k=0;k<e.values.length;k++) {
          var difference=a.values[k]-e.values[k],wanted=k%2===0?dx:dy;
          if(!isFinite(difference))throw new Error("复制后的坐标无效，已回滚。");
          if(Math.abs(difference-wanted)>.1)uniform=false;
        }
      }
      return {shift:[dx,dy],uniform:uniform,actual:actual};
    }
    function failure(reason,state) {
      var details=[];
      for(var i=0;i<expected.length&&i<12;i++)details.push({sourceId:expected[i].id,targetId:state.actual[i].id,path:expected[i].path,geometry:expected[i].geometry,expected:expected[i].values,actual:state.actual[i].values});
      throw new Error(reason+"，已回滚。 [NIVO_DUPLICATE sourceId="+original.id+" targetId="+copy.id+" geometry="+stringify(details)+"]");
    }
    function textAt(root,path) {var item=root;for(var i=0;i<path.length;i++)item=item.layers[path[i]];return item;}
    function hasGroupMasks(root) {
      var d=descriptor(root.id),keys=["hasUserMask","hasVectorMask","hasFilterMask"];
      for(var k=0;k<keys.length;k++)if(d.hasKey(s2t(keys[k]))&&d.getBoolean(s2t(keys[k])))return true;
      if(root.typename==="LayerSet")for(var i=0;i<root.layers.length;i++)if(hasGroupMasks(root.layers[i]))return true;
      return false;
    }
    function restoreTextAnchors(state) {
      // A per-text repair is safe only for text-only, unmasked subtrees. Never
      // reposition arbitrary graphics or masked groups from clipped bounds.
      for(var i=0;i<expected.length;i++)if(!expected[i].text)failure("复制后图形与文字位移不一致",state);
      if(hasGroupMasks(original))failure("复制后带蒙版的组位移不一致",state);
      for(var i=0;i<expected.length;i++) {
        var e=expected[i],a=state.actual[i],leaf=textAt(copy,e.path),master=textAt(original,e.path);
        var sourceText=descriptor(master.id).getObjectValue(s2t("textKey"));
        var copiedText=descriptor(leaf.id).getObjectValue(s2t("textKey"));
        if(String(leaf.textItem.contents)!==String(master.textItem.contents)||
          canonicalTypography(sourceText,master.textItem.contents)!==canonicalTypography(copiedText,leaf.textItem.contents)||
          !sameTextShape(sourceText,copiedText))failure("复制后文字样式或变换发生变化",state);
        var masterFrame=master.textItem.kind===TextType.PARAGRAPHTEXT,copyFrame=leaf.textItem.kind===TextType.PARAGRAPHTEXT;
        if(masterFrame!==copyFrame || (masterFrame&&(Math.abs(master.textItem.width.as("px")-leaf.textItem.width.as("px"))>.1||Math.abs(master.textItem.height.as("px")-leaf.textItem.height.as("px"))>.1)))failure("复制后文字框发生变化",state);
        var dx=e.values[0]-a.values[0],dy=e.values[1]-a.values[1];
        if(Math.abs(dx)>.01||Math.abs(dy)>.01)leaf.translate(px(dx),px(dy));
        var repaired=descriptor(leaf.id).getObjectValue(s2t("textKey"));
        if(!sameTextShape(sourceText,repaired)||canonicalTypography(sourceText,master.textItem.contents)!==canonicalTypography(repaired,leaf.textItem.contents))failure("校正文字定位时样式或变换发生变化",inspect(copy));
      }
    }
    function sameTextShape(a,b) {
      // tx/ty are positional components and can be represented differently by
      // old versions; the actual anchor is checked separately after repair.
      var aa=transformValue(a),bb=transformValue(b);
      return sameTransform(aa?aa.slice(0,4).concat([0,0]):null,bb?bb.slice(0,4).concat([0,0]):null);
    }
    try {
      copy=original.duplicate(original,ElementPlacement.PLACEBEFORE);
      if(copy.parent.id!==original.parent.id)throw new Error("复制后的语言组不在母版所在画板，已回滚。");
      var state=inspect(copy),shift=state.shift;
      if(state.uniform){if(Math.abs(shift[0])>.01||Math.abs(shift[1])>.01)copy.translate(px(-shift[0]),px(-shift[1]));}
      else restoreTextAnchors(state);
      state=inspect(copy);shift=state.shift;
      if(!state.uniform||Math.abs(shift[0])>.1||Math.abs(shift[1])>.1)failure("无法保持母版原位",state);
      state=inspect(original);shift=state.shift;
      if(!state.uniform||Math.abs(shift[0])>.1||Math.abs(shift[1])>.1)failure("复制时母版位置发生变化",state);
      return copy;
    } catch(error) {if(copy)try{copy.remove();}catch(_){}throw error;}
  }
  // Layout helpers begin: pure bounded search, exercised independently of PS.
  function boundedFontFit(measure,minimum) {
    var first=measure(1);if(first.fits)return {scale:1,measurement:first};
    var low=minimum,high=1,best=measure(low);
    if(!best.fits)return {scale:low,measurement:best};
    for(var iteration=0;iteration<6;iteration++){
      var middle=(low+high)/2,current=measure(middle);
      if(current.fits){low=middle;best=current;}else high=middle;
    }
    return {scale:low,measurement:best};
  }
  function sameBounds(a,b,tolerance) {
    for(var i=0;i<4;i++)if(Math.abs(a[i]-b[i])>tolerance)return false;
    return true;
  }
  function boardLineWidth(anchor,alignment,board) {
    var width=board[2]-anchor;
    if(alignment.indexOf("CENTER")>=0)width=2*Math.min(anchor-board[0],board[2]-anchor);
    else if(alignment.indexOf("RIGHT")>=0)width=anchor-board[0];
    return Math.max(1,width-3);
  }
  function legalScriptLines(content,maxWidth,measure) {
    var paragraphs=String(content).replace(/\r\n|\r/g,"\n").split("\n"),lines=[];
    for(var p=0;p<paragraphs.length;p++){
      var tokens=paragraphs[p].match(/[ \t]+|[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af]|[^ \t\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g)||[],pieces=[],space="",opening="";
      for(var i=0;i<tokens.length;i++){
        var token=tokens[i];
        if(/^[ \t]+$/.test(token)){space+=token;continue;}
        if(/^[、。，．！？：；）】」』〕〉》\u3099\u309a\ufe00-\ufe0f]+$/.test(token)&&pieces.length){pieces[pieces.length-1].text+=space+token;space="";continue;}
        if(/^[（【「『〔〈《]+$/.test(token)){opening+=space+token;space="";continue;}
        pieces.push({before:space,text:opening+token});space="";opening="";
      }
      var line="";
      for(var j=0;j<pieces.length;j++){
        var piece=pieces[j],candidate=line+piece.before+piece.text;
        if(line && measure(candidate)>maxWidth){lines.push(line);line=piece.text;}else line=candidate;
      }
      lines.push(line+space+opening);
    }
    return lines.join("\r");
  }
  function choosePointLines(content, maxWidth, originalLines, measure, penalty, minimal) {
    if(minimal && /[ \t]{2,}|[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(content))return legalScriptLines(content,maxWidth,measure);
    var explicit=String(content).replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n"), best=null;
    var scales=minimal?[1]:[1,0.88,0.76,0.64,0.52];
    for(var scale=0;scale<scales.length;scale++) {
      var wrapped=[], widths=[];
      for(var p=0;p<explicit.length;p++) {
        var words=explicit[p].split(/\s+/), line="";
        for(var w=0;w<words.length;w++) {
          if(!words[w])continue;
          var candidate=line ? line+" "+words[w] : words[w];
          if(line && measure(candidate)>maxWidth*scales[scale]) {wrapped.push(line);widths.push(measure(line));line=words[w];}
          else line=candidate;
        }
        wrapped.push(line);widths.push(measure(line));
      }
      var score=0, widest=0, total=0;
      for(var i=0;i<widths.length;i++){widest=Math.max(widest,widths[i]);total+=widths[i];}
      var mean=total/Math.max(1,widths.length);
      for(var j=0;j<widths.length;j++)score+=Math.pow((widths[j]-mean)/Math.max(1,maxWidth),2);
      score+=Math.abs(wrapped.length-originalLines)*0.16;
      if(minimal)score+=wrapped.length*100;
      if(widest>maxWidth+1)score+=100+(widest-maxWidth)/Math.max(1,maxWidth);
      if(wrapped.length>1 && widths[widths.length-1]<widest*.3)score+=0.4;
      if(penalty)score+=penalty(wrapped.join("\r"));
      if(!best || score<best.score)best={text:wrapped.join("\r"),score:score};
    }
    return best.text;
  }
  function overlaps(a,b) {return Math.min(a[2],b[2])-Math.max(a[0],b[0])>1 && Math.min(a[3],b[3])-Math.max(a[1],b[1])>1;}
  function outsideRegion(bounds,area,tolerance) {
    return bounds[0]<area.x-tolerance || bounds[1]<area.y-tolerance || bounds[2]>area.x+area.width+tolerance || bounds[3]>area.y+area.height+tolerance;
  }
  function retainedTextCollisions(rendered, ownerTexts, updatingExisting) {
    var changed={}, hits=[];
    for(var i=0;i<rendered.length;i++)changed["$"+(updatingExisting ? rendered[i].id : rendered[i].sourceId)]=true;
    for(var ri=0;ri<rendered.length;ri++)for(var ti=0;ti<ownerTexts.length;ti++) {
      var other=ownerTexts[ti];if(changed["$"+other.id])continue;
      if(overlaps(rendered[ri].bounds,other.rect) && !overlaps(rendered[ri].original,other.rect))
        hits.push({layerId:rendered[ri].id,otherId:other.id});
    }
    return hits;
  }
  function remapStyleSegments(segments,content,allowSubset) {
    var original="",owners=[],result=[],cursor=0;
    for(var s=0;s<segments.length;s++){
      var text=String(segments[s].text).replace(/\r\n|\n/g,"\r");
      original+=text;for(var t=0;t<text.length;t++)owners.push(segments[s].styleId);
    }
    if(original.replace(/\s/g,"")!==String(content).replace(/\s/g,"")){
      if(!allowSubset)throw new Error("换行修改了译文字符，无法可靠继承样式");
      var compact="",compactOwners=[],needle=String(content).replace(/\s/g,"");
      for(var q=0;q<original.length;q++)if(!/\s/.test(original.charAt(q))){compact+=original.charAt(q);compactOwners.push(owners[q]);}
      var first=compact.indexOf(needle);if(first<0)throw new Error("无法测量译文样式片段");
      var identities=compactOwners.slice(first,first+needle.length).join("|");
      for(var match=compact.indexOf(needle,first+1);match>=0;match=compact.indexOf(needle,match+1))if(compactOwners.slice(match,match+needle.length).join("|")!==identities)throw new Error("重复文案的样式测量存在歧义");
      original=compact.substring(first,first+needle.length);owners=compactOwners.slice(first,first+needle.length);
    }
    for(var i=0;i<String(content).length;i++){
      var character=String(content).charAt(i),style;
      if(/\s/.test(character)){
        style=owners[Math.min(cursor,owners.length-1)]||owners[0];
        while(cursor<original.length&&/\s/.test(original.charAt(cursor)))cursor++;
      }else{
        while(cursor<original.length&&/\s/.test(original.charAt(cursor)))cursor++;
        if(original.charAt(cursor)!==character)throw new Error("译文单词样式映射失败");
        style=owners[cursor++];
      }
      var previous=result.length?result[result.length-1]:null;
      if(previous&&previous.styleId===style)previous.text+=character;
      else result.push({styleId:style,text:character});
    }
    return result;
  }
  // Layout helpers end.
  function writeStyledText(layer,segments,styles) {
    var content="",ranges=new ActionList(),offset=0;
    for(var i=0;i<segments.length;i++)content+=segments[i].text;
    layer.textItem.contents=content;
    var td=descriptor(layer.id).getObjectValue(s2t("textKey"));
    td.putString(s2t("textKey"),content);
    for(var i=0;i<segments.length;i++){
      var segment=segments[i],style=styles[segment.styleId];if(!style)throw new Error("母版样式编号已变化");
      var range=new ActionDescriptor();range.putInteger(s2t("from"),offset);offset+=segment.text.length;
      range.putInteger(s2t("to"),offset+(i===segments.length-1?1:0));range.putObject(s2t("textStyle"),s2t("textStyle"),style);
      ranges.putObject(s2t("textStyleRange"),range);
    }
    td.putList(s2t("textStyleRange"),ranges);
    var ref=new ActionReference();ref.putIdentifier(s2t("layer"),layer.id);
    var set=new ActionDescriptor();set.putReference(s2t("null"),ref);set.putObject(s2t("to"),s2t("textLayer"),td);
    executeAction(s2t("set"),set,DialogModes.NO);
    if(String(layer.textItem.contents)!==content)throw new Error("样式写入后译文内容不一致，已回滚");
  }
  function verifyStyledText(td,segments,styles) {
    var ranges=td.getList(s2t("textStyleRange")),offset=0;
    for(var i=0;i<segments.length;i++){
      var segment=segments[i],end=offset+segment.text.length,covered=offset;
      for(var j=0;j<ranges.count;j++){
        var range=ranges.getObjectValue(j),a=Math.max(offset,range.getInteger(s2t("from"))),b=Math.min(end,range.getInteger(s2t("to")));
        if(b<=a)continue;
        if(segment.text.substring(a-offset,b-offset).replace(/\s/g,"")&&!sameVisualStyle(visualStyle(range.getObjectValue(s2t("textStyle"))),visualStyle(styles[segment.styleId])))throw new Error("对应单词的字号、字体或样式变化，已回滚");
        covered=Math.max(covered,b);
      }
      if(covered<end)throw new Error("译文样式范围不完整，已回滚");offset=end;
    }
  }
  function scaledWordStyles(styles,factor) {
    var result={},keys=["size","impliedFontSize","leading","impliedLeading","baselineShift","impliedBaselineShift"];
    for(var id in styles)if(styles.hasOwnProperty(id)){
      var value=new ActionDescriptor();value.fromStream(styles[id].toStream());
      if(factor!==1)for(var k=0;k<keys.length;k++){
        var key=s2t(keys[k]);if(!value.hasKey(key))continue;
        var type=value.getType(key);
        if(type===DescValueType.UNITDOUBLE)value.putUnitDouble(key,value.getUnitDoubleType(key),value.getUnitDoubleValue(key)*factor);
        else if(type===DescValueType.DOUBLETYPE)value.putDouble(key,value.getDouble(key)*factor);
      }
      result[id]=value;
    }
    return result;
  }
  function fitParagraph(layer,text,styled) {
    var temp=null;
    try {
      // Compose once before measuring. Only disposable clones grow their frame;
      // comparing clipped and fully composed glyph bounds exposes hidden copy.
      if(styled)writeStyledText(layer,remapStyleSegments(styled.segments,text),styled.styles);
      else layer.textItem.contents=text;
      var runs=styledRuns(descriptor(layer.id).getObjectValue(s2t("textKey")),text),segments=[];
      for(var i=0;i<runs.runs.length;i++)segments.push({styleId:runs.runs[i].id,text:runs.runs[i].text});
      var height=layer.textItem.height.as("px"),cache={},measurements=0;
      temp=duplicateInPlace(layer);
      function measure(factor) {
        var key=String(factor);if(cache[key])return cache[key];
        measurements++;output.metrics.wrapMeasurements++;
        temp.textItem.height=px(height);
        writeStyledText(temp,segments,scaledWordStyles(runs.styles,factor));
        var clipped=rect(temp);
        temp.textItem.height=px(Math.min(300000,Math.max(32768,height*32,doc.height.as("px")*4)));
        var full=rect(temp);
        return cache[key]={fits:sameBounds(clipped,full,0.5),bounds:full};
      }
      var fitted=boundedFontFit(measure,0.75),styles=scaledWordStyles(runs.styles,fitted.scale);
      writeStyledText(layer,segments,styles);
      return {text:text,bounds:fitted.measurement.bounds,fontScale:fitted.scale,frameOverflow:!fitted.measurement.fits,fitMeasurements:measurements,styled:{segments:segments,styles:styles}};
    } finally {if(temp)temp.remove();}
  }
  function measuredWrap(layer, content, area, owner, originalId, styled) {
    var temp = null, original=String(layer.textItem.contents), board=payload.boardRect;
    try {
      var text=String(content).replace(/\r\n|\n/g,"\r");
      function write(target,value,subset){if(styled)writeStyledText(target,remapStyleSegments(styled.segments,value,subset),styled.styles);else target.textItem.contents=value;}
      if(payload.layoutPolicy==="frame-fit-v1"){
        if(layer.textItem.kind===TextType.PARAGRAPHTEXT)return fitParagraph(layer,text,styled);
        // Point text inherits anchor/size/alignment only, never EN glyph width.
        write(layer,text);output.metrics.pointFastPaths++;
        return {text:text,bounds:rect(layer),fontScale:1,fitMeasurements:0};
      }
      if(layer.textItem.kind===TextType.PARAGRAPHTEXT) {
        temp=duplicateInPlace(layer);
        output.metrics.wrapMeasurements++;
        // Keep native Photoshop paragraph composition and the original width.
        // Only the temporary clone grows, to expose otherwise clipped glyphs.
        write(temp,text);
        temp.textItem.height=px(Math.min(300000,Math.max(32768,doc.height.as("px")*4)));
      } else {
        // Most labels fit without recomposition. No duplicate and no candidate
        // measurement is needed in that case; keep the original anchor.
        write(layer,text);
        var direct=rect(layer),canvas={x:board[0],y:board[1],width:board[2]-board[0],height:board[3]-board[1]};
        if(!outsideRegion(direct,canvas,1)){output.metrics.pointFastPaths++;return {text:text,width:direct[2]-direct[0],height:direct[3]-direct[1],bounds:direct};}
        temp=duplicateInPlace(layer);
        var anchor=layer.textItem.position[0].as("px"),alignment=String(layer.textItem.justification),lineWidth=boardLineWidth(anchor,alignment,board);
        var cache={};
        function measure(value){var key="$"+value;if(cache[key]===undefined){output.metrics.wrapMeasurements++;write(temp,value,true);var bounds=rect(temp);cache[key]=bounds[2]-bounds[0];}return cache[key];}
        function penalty(value) {
          write(temp,value);var b=rect(temp), score=0;
          if(outsideRegion(b,canvas,1))score+=10000;
          return score;
        }
        var originalLines=original.replace(/\r\n|\r/g,"\n").split("\n").length;
        text=choosePointLines(text,lineWidth,originalLines,measure,penalty,true);
        write(temp,text);
      }
      var bounds = rect(temp);
      return {text:text,width:bounds[2]-bounds[0],height:bounds[3]-bounds[1],bounds:bounds};
    } finally {if(temp)temp.remove();}
  }
  function perform() {
    if (!target) {target = duplicateInPlace(source); target.name = payload.language; target.visible = false;}
    var rendered=[];
    for (var bi = 0; bi < payload.bindings.length; bi++) {
      var binding = payload.bindings[bi], layer;
      if (payload.target) layer = find(target,binding.targetId);
      else {
        layer = target;
        for (var pi = 0; pi < binding.indexPath.length; pi++) layer = layer.layers[binding.indexPath[pi]];
      }
      if (!layer || layer.kind !== LayerKind.TEXT) throw new Error("目标文字图层无效。");
      var name = layer.name, size = layer.textItem.size.as("pt"), font = layer.textItem.font;
      var beforePosition=[layer.textItem.position[0].as("px"),layer.textItem.position[1].as("px")];
      var beforeAlignment=String(layer.textItem.justification);
      var beforeFrame=layer.textItem.kind===TextType.PARAGRAPHTEXT ? [layer.textItem.width.as("px"),layer.textItem.height.as("px")] : null;
      var beforeDescriptor=descriptor(layer.id).getObjectValue(s2t("textKey"));
      var beforeTypography=canonicalTypography(beforeDescriptor,layer.textItem.contents), beforeTransform=transformValue(beforeDescriptor);
      var originalBounds=rect(layer),styled=null,finalSegments=null;
      if(binding.styleSegments){
        styled={segments:binding.styleSegments,styles:styledRuns(beforeDescriptor,String(layer.textItem.contents)).styles};
        if(!styled.segments.length)throw new Error("译文缺少单词样式对应");
      }
      var area = binding.region, measured = measuredWrap(layer,binding.text,area,payload.target || payload.source,payload.target ? binding.targetId : binding.sourceId,styled);
      if(measured.styled)styled=measured.styled;
      if(styled){finalSegments=remapStyleSegments(styled.segments,measured.text);writeStyledText(layer,finalSegments,styled.styles);}
      else if(String(layer.textItem.contents)!==measured.text)layer.textItem.contents = measured.text;
      layer.name = name;
      // Contents may change; the actual text anchor, frame and transform must
      // not. A safety rectangle is a constraint, never a relocation command.
      if(Math.abs(layer.textItem.position[0].as("px")-beforePosition[0])>.01 || Math.abs(layer.textItem.position[1].as("px")-beforePosition[1])>.01)
        throw new Error("文字定位点发生意外变化，已回滚。");
      if(beforeFrame && (Math.abs(layer.textItem.width.as("px")-beforeFrame[0])>.01 || Math.abs(layer.textItem.height.as("px")-beforeFrame[1])>.01))
        throw new Error("原有文字框发生意外变化，已回滚。");
      if (!styled && (Math.abs(layer.textItem.size.as("pt") - size) > 0.001 || layer.textItem.font !== font))
        throw new Error("文字字号或字体发生意外变化，已回滚。");
      if(String(layer.textItem.justification)!==beforeAlignment)throw new Error("文字对齐方式发生意外变化，已回滚。");
      var renderedText=descriptor(layer.id).getObjectValue(s2t("textKey")),renderedStyles=renderedText.getList(s2t("textStyleRange"));
      if(styled)verifyStyledText(renderedText,finalSegments,styled.styles);
      else if(canonicalTypography(renderedText,layer.textItem.contents)!==beforeTypography)
        throw new Error("文字排版样式发生意外变化，已回滚。");
      if(!sameTransform(beforeTransform,transformValue(renderedText)))
        throw new Error("文字变换发生意外变化，已回滚。");
      for(var rs=0;rs<renderedStyles.count;rs++) {
        var renderedStyle=renderedStyles.getObjectValue(rs).getObjectValue(s2t("textStyle"));
        if((renderedStyle.hasKey(s2t("fontAvailable"))&&!renderedStyle.getBoolean(s2t("fontAvailable"))) ||
          (!styled&&renderedStyle.hasKey(s2t("fontPostScriptName"))&&renderedStyle.getString(s2t("fontPostScriptName"))!==font)) {
          output.issues.push({layerId:layer.id,message:"检测到字体替代或不可用字体，请检查重音字符及缺字"});break;
        }
      }
      var finalBounds = rect(layer), board = payload.boardRect;
      if(measured.frameOverflow)output.issues.push({layerId:layer.id,message:"已缩小至 75% 下限，区域文本仍可能裁切，请扩大母版文字区域后重试"});
      if (beforeFrame && payload.layoutPolicy!=="frame-fit-v1" && outsideRegion(measured.bounds,{x:finalBounds[0],y:finalBounds[1],width:Math.max(1,finalBounds[2]-finalBounds[0]),height:Math.max(1,finalBounds[3]-finalBounds[1])},1))
        output.issues.push({layerId:layer.id,message:"文字超出原文字框，部分内容可能被裁切；未调整字号或文字框"});
      if (outsideRegion(measured.bounds,{x:board[0],y:board[1],width:board[2]-board[0],height:board[3]-board[1]},1))
        output.issues.push({layerId:layer.id,message:"文字仍超出画板；定位与文字框未移动，请检查此层"});
      rendered.push({id:layer.id,sourceId:binding.sourceId,bounds:measured.bounds,original:originalBounds});
      output.layers.push({sourceId:binding.sourceId,targetId:layer.id,region:area,position:beforePosition,frame:beforeFrame,bounds:measured.bounds,fontScale:measured.fontScale || 1,fitMeasurements:measured.fitMeasurements || 0});
    }
    for(var a=0;a<rendered.length;a++)for(var b=a+1;b<rendered.length;b++) {
      if(overlaps(rendered[a].bounds,rendered[b].bounds)&&!overlaps(rendered[a].original,rendered[b].original))
        output.issues.push({layerId:rendered[a].id,message:"译文与相邻文字发生新增碰撞；定位未移动，请检查文字区域"});
    }
    var owner=payload.target || payload.source, obstacles=owner.graphics.concat(owner.scene || []);
    var retainedHits=retainedTextCollisions(rendered,owner.texts,Boolean(payload.target));
    for(var hi=0;hi<retainedHits.length;hi++)
      output.issues.push({layerId:retainedHits[hi].layerId,message:"译文与保留的额外文字发生新增碰撞；请检查留白"});
    for(var ri=0;ri<rendered.length;ri++)for(var gi=0;gi<obstacles.length;gi++) {
      if(overlaps(rendered[ri].bounds,obstacles[gi].rect)&&!overlaps(rendered[ri].original,obstacles[gi].rect))
        output.issues.push({layerId:rendered[ri].id,message:"译文与语言组内图形发生新增碰撞；请检查留白"});
    }
  }
  try {
    app.preferences.rulerUnits = Units.PIXELS;
    app.displayDialogs = DialogModes.NO;
    $.global.__nivoMultilingualCommit = perform;
    doc.suspendHistory("Nivo 多语种：" + payload.language,"$.global.__nivoMultilingualCommit()");
    validation.history=historyToken();delete validation.signatures[String(target.id)];
  } catch (error) {
    $.global.__nivoValidation=null;
    doc.activeHistoryState = history;
    throw error;
  } finally {
    $.global.__nivoMultilingualCommit = null;
    app.preferences.rulerUnits = oldRuler; app.displayDialogs = oldDialogs;
    try {doc.activeLayer = oldLayer;} catch (_) {}
  }
  output.groupId = target.id;
  output._validation=validation;
  return encoded(output);
} catch (error) {
  return encoded({ok:false,message:String(error.message)+" [NIVO_SCRIPT app=PS version="+String(app.version)+" operation="+operation+" line="+(error.line||0)+"]",line:error.line || 0});
}
