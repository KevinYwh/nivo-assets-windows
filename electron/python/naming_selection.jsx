// Illustrator document coordinates: left, top, right, bottom (Y points up).
function namingAiSelectedBoards(doc) {
  var epsilon = 0.01, selection = doc.selection;
  if (!selection || !selection.length) return {error:"NO_SEL_AI_OBJECT"};

  function rect(value) {
    if (!value || value.length !== 4) return null;
    var x1=Number(value[0]), y1=Number(value[1]), x2=Number(value[2]), y2=Number(value[3]);
    if (!isFinite(x1)||!isFinite(y1)||!isFinite(x2)||!isFinite(y2)) return null;
    return [Math.min(x1,x2), Math.max(y1,y2), Math.max(x1,x2), Math.min(y1,y2)];
  }
  function readBounds(item, property) { try { return rect(item[property]); } catch (_) { return null; } }
  function intersect(a,b) {
    var x1=Math.max(a[0],b[0]), y1=Math.min(a[1],b[1]), x2=Math.min(a[2],b[2]), y2=Math.max(a[3],b[3]);
    return x1<=x2 && y1>=y2 ? [x1,y1,x2,y2] : null;
  }
  function clippingPath(group) {
    // A single mask can be a path or a compound path. Never use the bounds
    // of the underlying placed/raster content as a substitute for the mask.
    try {
      var entries=group.pageItems;
      for (var i=0;i<entries.length;i++) {
        var child=entries[i], isMask=false;
        try {
          if (child.parent != group) continue;
          if (child.typename==="PathItem") isMask=child.clipping;
          else if (child.typename==="CompoundPathItem") {
            for(var p=0;p<child.pathItems.length;p++) if(child.pathItems[p].clipping) {isMask=true;break;}
          }
          if(isMask) return readBounds(child,"geometricBounds");
        } catch (_) {}
      }
    } catch (_) {}
    return null;
  }
  function region(item) {
    var bounds=readBounds(item,"visibleBounds") || readBounds(item,"geometricBounds");
    if (!bounds) return null;
    // Check the selected group itself and ancestor masks for direct-selected contents.
    for (var node=item, depth=0; node && depth<64; depth++) {
      try {
        if (node.typename==="Layer" || node.typename==="Document") break;
        if (node.typename==="GroupItem" && node.clipped) {
          var mask=clippingPath(node);
          if (mask) {bounds=intersect(bounds,mask);if(!bounds)return null;}
        }
        node=node.parent;
      } catch (_) { break; }
    }
    return bounds;
  }
  function hits(subject, overlap) {
    return overlap && (subject[2]-subject[0]<=epsilon || overlap[2]-overlap[0]>epsilon)
      && (subject[1]-subject[3]<=epsilon || overlap[1]-overlap[3]>epsilon);
  }
  var boards=[], found=[], uncertain=[];
  for (var a=0;a<doc.artboards.length;a++) boards.push(rect(doc.artboards[a].artboardRect));
  for (var s=0;s<selection.length;s++) {
    var bounds=region(selection[s]);
    if (!bounds) continue;
    var matches=[];
    for (var b=0;b<boards.length;b++) {
      if(!boards[b])continue;
      if (hits(bounds,intersect(bounds,boards[b]))) matches.push(b);
    }
    if (matches.length===1) found[matches[0]]=true;
    else if (matches.length>1) for(var m=0;m<matches.length;m++) uncertain[matches[m]]=true;
  }
  var names=[], count=0, targets=[];
  for(var n=0;n<boards.length;n++){
    if(found[n])targets.push(n);
    if(uncertain[n]){
      count++;
      if(names.length<8) names.push("「"+String(doc.artboards[n].name)+"」（第 "+(n+1)+" 个）");
    }
  }
  if(count) return {error:"选中对象跨越多个画板，无法确定归属："+names.join("、")+(count>names.length?"等 "+count+" 个":"")+"。本次未命名。请用直接选择工具选中目标画板内的对象，或切换到「所有画板」。"};
  return targets.length ? {targets:targets} : {error:"NO_ARTBOARD_FROM_SELECTION"};
}
