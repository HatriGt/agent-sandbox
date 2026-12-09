(function(){
  var flow=document.querySelector(".react-flow"); var svgs=flow.querySelectorAll(":scope > svg"); var s=svgs[svgs.length-1];
  var ps=s?s.querySelectorAll("path"):[];
  return JSON.stringify({overlayPaths:ps.length,origEdgePaths:flow.querySelectorAll(".react-flow__edge-path").length,nodes:flow.querySelectorAll(".react-flow__node").length,gT:s&&s.querySelector("g").getAttribute("transform"),vpT:getComputedStyle(flow.querySelector(".react-flow__viewport")).transform,vpStyle:flow.querySelector(".react-flow__viewport").getAttribute("style"),settled:document.documentElement.getAttribute("data-settled")});
})()
