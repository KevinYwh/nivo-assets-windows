// ES3-compatible. No network, no original-document save, no retained native DOM references.
try {
  if (!app.documents.length) throw new Error("当前 Adobe 应用没有打开文档。");
  var doc=app.activeDocument, isPS=payload.app==="PS", tokens=payload.tokens, boards=[], languages=[], inventory=[], objects={};
  function has(list,value){for(var i=0;i<list.length;i++)if(list[i]===value)return true;return false;}
  // Same language-name matcher as Switch Preview; native artboards still own exports.
  function code(value){return nivoLanguageToken(value,tokens);}
  function issue(board,text){if(!has(board.issues,text))board.issues.push(text);}
  function bounds(item){var b=isPS?item.bounds:item.geometricBounds;return isPS?[b[0].as("px"),b[1].as("px"),b[2].as("px"),b[3].as("px")]:[b[0],-b[1],b[2],-b[3]];}
  function board(id,name,r){return {id:id,name:String(name),rect:r,width:Math.max(1,Math.round(r[2]-r[0])),height:Math.max(1,Math.round(r[3]-r[1])),languages:[],issues:[]};}
  function psRect(item){var ref=new ActionReference();ref.putIdentifier(stringIDToTypeID("layer"),item.id);var desc=executeActionGet(ref),s=stringIDToTypeID;if(desc.hasKey(s("artboardEnabled"))?!desc.getBoolean(s("artboardEnabled")):!desc.hasKey(s("artboard")))return null;var r=desc.getObjectValue(s("artboard")).getObjectValue(s("artboardRect"));return [r.getDouble(s("left")),r.getDouble(s("top")),r.getDouble(s("right")),r.getDouble(s("bottom"))];}
  function walkPS(parent,current,languageParent,active,route){
    for(var i=0;i<parent.layers.length;i++){
      var item=parent.layers[i],r=null,c=item.typename==="LayerSet"?code(item.name):"",b=current,key=route+"/"+i;
      objects[key]=item;
      if(item.typename==="LayerSet")r=psRect(item);
      if(r){b=board(item.id,item.name,r);boards.push(b);objects["board:"+b.id]=key;}
      var text="";try{if(item.kind===LayerKind.TEXT)text=String(item.textItem.contents);}catch(_){}
      inventory.push([key,item.id,String(item.name),!!item.visible,text]);
      if(c){
        var entry={key:key,code:c,boardId:b?b.id:-1,active:active};languages.push(entry);
        if(b&&active){if(!has(b.languages,c))b.languages.push(c);if(languageParent)issue(b,"语言组存在嵌套，请先调整为同级语种组。");}
        else if(!b){for(var x=0;x<boards.length;x++)issue(boards[x],"存在画板外语种组，无法可靠归属。");}
      }
      if(item.typename==="LayerSet")walkPS(item,b,languageParent||c,active&&(r||c?true:!!item.visible),key);
    }
  }
  function hits(r,b){return Math.min(r[2],b[2])-Math.max(r[0],b[0])>0.01&&Math.min(r[3],b[3])-Math.max(r[1],b[1])>0.01;}
  function colorSignature(color){if(!color)return "";var result=[String(color.typename)];if(color.typename==="RGBColor")result.push(color.red,color.green,color.blue);else if(color.typename==="CMYKColor")result.push(color.cyan,color.magenta,color.yellow,color.black);else if(color.typename==="GrayColor")result.push(color.gray);else if(color.typename==="SpotColor")result.push(String(color.spot.name),color.tint);return result;}
  function appearance(item){var result=[];try{result.push(String(item.uuid));}catch(_){}try{result.push(Number(item.opacity));}catch(_){}try{result.push(colorSignature(item.fillColor),colorSignature(item.strokeColor),item.strokeWidth);}catch(_){}try{var a=item.textRange.characterAttributes;result.push(a.size,a.textFont.name,colorSignature(a.fillColor));}catch(_){}return result;}
  function walkItems(parent,lang,route,active){
    for(var i=0;i<parent.pageItems.length;i++){
      var item=parent.pageItems[i];if(item.parent!==parent)continue;
      var key=route+"/p"+i,r;
      try{r=bounds(item);}catch(_){if(lang)for(var z=0;z<boards.length;z++)issue(boards[z],"语种对象边界无法读取。");continue;}
      var text="";try{if(item.typename==="TextFrame")text=String(item.contents);}catch(_){}
      inventory.push([key,String(item.name),item.typename,!!item.hidden,!!item.locked,r,text,appearance(item)]);
      if(item.typename==="GroupItem"){walkItems(item,lang,key,active&&!item.hidden);continue;}
      if(!lang||!active||item.hidden)continue;
      var matches=[];for(var j=0;j<boards.length;j++)if(hits(r,boards[j].rect))matches.push(boards[j]);
      for(var m=0;m<matches.length;m++){
        if(!has(matches[m].languages,lang.code))matches[m].languages.push(lang.code);
        if(matches.length>1)issue(matches[m],"语种对象跨越多个画板，请先明确归属。");
        if(lang.nested)issue(matches[m],"语言图层存在嵌套，请先调整为同级语言图层。");
      }
    }
  }
  function walkAI(parent,languageParent,route,active){
    for(var i=0;i<parent.layers.length;i++){
      var layer=parent.layers[i],key=route+"/l"+i,c=code(layer.name),lang=languageParent;
      objects[key]=layer;inventory.push([key,String(layer.name),!!layer.visible,!!layer.locked]);
      if(c){lang={key:key,code:c,active:active,nested:!!languageParent};languages.push(lang);}
      var next=active&&(c?true:!!layer.visible);
      walkItems(layer,lang,key,next);walkAI(layer,lang,key,next);
    }
  }
  var path="";try{path=doc.fullName.fsName;}catch(_){}
  var stamp="";
  if(isPS){
    walkPS(doc,null,"",true,"");
    var outside=false;for(var o=0;o<languages.length;o++)if(languages[o].boardId===-1)outside=true;
    if(outside)for(var b=0;b<boards.length;b++)issue(boards[b],"存在画板外语种组，无法可靠归属。");
    try{stamp=String(doc.historyStates.length)+":"+doc.activeHistoryState.name;}catch(_){}
  }else{
    for(var a=0;a<doc.artboards.length;a++){var ar=doc.artboards[a].artboardRect;boards.push(board(a,doc.artboards[a].name,[ar[0],-ar[1],ar[2],-ar[3]]));}
    walkAI(doc,null,"",true);
  }
  var snapshot={ok:true,document:String(doc.name),documentId:isPS?String(doc.id):path+"|"+doc.name,path:path,boards:boards,inventory:inventory,stamp:stamp};
  if(operation==="scan")return encoded(snapshot);
  if(operation!=="export")throw new Error("未知导出操作。");
  if(stringify(snapshot)!==stringify(payload.expected))throw new Error("文档、画板、显示状态或语种结构已变化，请重新扫描。");
  var chosen=null;for(var q=0;q<boards.length;q++)if(boards[q].id===payload.boardId)chosen=boards[q];
  if(!chosen||chosen.issues.length||(payload.language&&!has(chosen.languages,payload.language)))throw new Error("画板或语种无效。");
  var savedVisibility=[],copy=null,oldSelection=null,oldLayer=null,oldBoard=null,oldDialogs=null,restoreErrors=[],failure=null;
  function remember(item,visible){var found=false;for(var i=0;i<savedVisibility.length;i++)if(savedVisibility[i].item===item){found=true;break;}if(!found)savedVisibility.push({item:item,visible:!!item.visible});if(item.visible!==visible)item.visible=visible;}
  function routeFind(root,key){var parts=key.split("/"),item=root;for(var i=1;i<parts.length;i++){var n=parts[i];item=item.layers[Number(n.charAt(0)==="l"?n.slice(1):n)];}return item;}
  try{
    if(isPS){
      oldDialogs=app.displayDialogs;app.displayDialogs=DialogModes.NO;
      // All visibility and crop changes are confined to a disposable duplicate.
      var base=objects["board:"+chosen.id],r=chosen.rect,isolated=false;
      // Only use PS Make Document from Layer when no external artwork can overlap.
      if(doc.layers.length===boards.length){
        try{
          for(var j=0;j<boards.length;j++)if(!/^\/\d+$/.test(objects["board:"+boards[j].id]))throw new Error("nested");
          var s=stringIDToTypeID,dsc=new ActionDescriptor(),dst=new ActionReference(),src=new ActionReference();
          dst.putClass(s("document"));src.putIdentifier(s("layer"),chosen.id);
          dsc.putReference(s("null"),dst);dsc.putReference(s("using"),src);
          dsc.putString(s("name"),"Nivo board temporary");dsc.putInteger(s("version"),5);
          executeAction(s("make"),dsc,DialogModes.NO);
          if(app.activeDocument.id===doc.id)throw new Error("no copy");
          copy=app.activeDocument;
          var single=copy.layers[0],rect=psRect(single);
          if(copy.layers.length!==1||single.name!==chosen.name||!rect||rect.join()!==r.join())throw new Error("layout");
          single.visible=true;isolated=true;
        }catch(unsupported){
          if(copy)copy.close(SaveOptions.DONOTSAVECHANGES);
          copy=null;app.activeDocument=doc;
        }
      }
      if(!isolated){
        copy=doc.duplicate("Nivo export temporary",false);
        for(var bl=0;bl<boards.length;bl++)routeBoard(copy,boards[bl].id,boards[bl].id===chosen.id);
      }
      for(var l=0;l<languages.length;l++)if(languages[l].boardId===chosen.id&&languages[l].active){
        var key=languages[l].key,target=routeFind(copy,isolated?"/0"+key.slice(base.length):key);
        if(code(target.name)!==languages[l].code)throw new Error("副本语种结构不一致。");
        target.visible=languages[l].code===payload.language;
      }
      app.activeDocument=copy;
      // A live artboard document can keep its full canvas after crop. Composite
      // visible layers without flattening transparency before cropping in pixels.
      var layered=copy;
      copy=layered.duplicate("Nivo export composite",true);
      layered.close(SaveOptions.DONOTSAVECHANGES);layered=null;
      app.activeDocument=copy;
      copy.crop([new UnitValue(r[0],"px"),new UnitValue(r[1],"px"),new UnitValue(r[2],"px"),new UnitValue(r[3],"px")]);
      var cw=Math.round(copy.width.as("px")),ch=Math.round(copy.height.as("px"));
      if(cw!==chosen.width||ch!==chosen.height)throw new Error("画板裁切异常："+chosen.name+" 得到 "+cw+"×"+ch+"，预期 "+chosen.width+"×"+chosen.height+"，画板坐标 "+r.join(","));
      if(copy.mode!==DocumentMode.RGB)copy.changeMode(ChangeMode.RGB);
      if(copy.bitsPerChannel!==BitsPerChannelType.EIGHT)copy.bitsPerChannel=BitsPerChannelType.EIGHT;
      copy.convertProfile("sRGB IEC61966-2.1",Intent.RELATIVECOLORIMETRIC,true,true);
      if(payload.format==="jpg"){
        try{
        var matte=copy.artLayers.add();matte.name="Nivo white matte";var white=new SolidColor();white.rgb.red=255;white.rgb.green=255;white.rgb.blue=255;
        copy.selection.selectAll();copy.selection.fill(white);copy.selection.deselect();matte.move(copy,ElementPlacement.PLACEATEND);copy.flatten();
        var jpg=new JPEGSaveOptions();jpg.quality=12;jpg.embedColorProfile=true;copy.saveAs(new File(payload.path),jpg,true,Extension.LOWERCASE);
        }catch(jpegError){throw new Error("PS_JPEG_FAILED: "+jpegError.message);}
      }else{var png=new PNGSaveOptions();copy.saveAs(new File(payload.path),png,true,Extension.LOWERCASE);}
    }else{
      oldLayer=doc.activeLayer;oldSelection=doc.selection;oldBoard=doc.artboards.getActiveArtboardIndex();oldDialogs=app.userInteractionLevel;app.userInteractionLevel=UserInteractionLevel.DONTDISPLAYALERTS;
      for(var ai=0;ai<languages.length;ai++){var language=languages[ai];if(language.active)remember(objects[language.key],language.code===payload.language);}
      doc.artboards.setActiveArtboardIndex(chosen.id);app.redraw();
      var opts=payload.format==="jpg"?new ExportOptionsJPEG():new ExportOptionsPNG24();opts.artBoardClipping=true;opts.antiAliasing=true;opts.horizontalScale=100;opts.verticalScale=100;
      if(payload.format==="jpg"){opts.qualitySetting=100;opts.embedICCProfile=true;opts.matte=true;var color=new RGBColor();color.red=255;color.green=255;color.blue=255;opts.matteColor=color;}
      else opts.transparency=true;
      doc.exportFile(new File(payload.path),payload.format==="jpg"?ExportType.JPEG:ExportType.PNG24,opts);
    }
  }catch(error){failure=error;}
  finally{
    if(layered&&layered!==copy)try{layered.close(SaveOptions.DONOTSAVECHANGES);}catch(_){restoreErrors.push("分层副本关闭失败");}
    if(copy)try{copy.close(SaveOptions.DONOTSAVECHANGES);}catch(_){restoreErrors.push("临时文档关闭失败");}
    try{if(isPS){app.activeDocument=doc;if(oldDialogs!==null)app.displayDialogs=oldDialogs;}else{
      for(var sv=savedVisibility.length-1;sv>=0;sv--)try{savedVisibility[sv].item.visible=savedVisibility[sv].visible;}catch(_){restoreErrors.push("语种显示状态恢复失败");}
      if(oldLayer)doc.activeLayer=oldLayer;if(oldBoard!==null)doc.artboards.setActiveArtboardIndex(oldBoard);doc.selection=oldSelection;if(oldDialogs!==null)app.userInteractionLevel=oldDialogs;
    }}catch(_){restoreErrors.push("应用状态恢复失败");}
  }
  if(restoreErrors.length)throw new Error("RESTORE_FAILED: "+restoreErrors.join("；")+(failure?"；"+failure.message:""));
  if(failure)throw failure;
  if(!new File(payload.path).exists)throw new Error("Adobe 未生成有效的图片文件。");
  return encoded({ok:true,isolated:!!isolated});
  function routeBoard(root,id,visible){
    var b=routeFind(root,objects["board:"+id]);
    b.visible=visible;
    if(visible){var p=b.parent;while(p&&p!==root){p.visible=true;p=p.parent;}}
  }
}catch(error){return encoded({ok:false,message:String(error.message),line:error.line||0});}
