importScripts('engine.js');onmessage=e=>{const {data,w,h,s,ramp,id}=e.data;postMessage({id,cells:ASCII.grid(data,w,h,s,ramp)});};
