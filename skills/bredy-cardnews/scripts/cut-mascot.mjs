// 작업 폴더의 mascot/sheet.png(2x2, 흰 배경) → mascot/{look,point,yay,think}.png, 바깥 흰 배경만 투명하게
import fs from 'fs';import {chromium} from '/Users/yoonseongjun/Desktop/pro/bredy-marketing/node_modules/playwright-core/index.mjs';
const b=await chromium.launch();const p=await b.newPage();const src='data:image/png;base64,'+fs.readFileSync('mascot/sheet.png').toString('base64');
const out=await p.evaluate(async src=>{const im=new Image();im.src=src;await im.decode();const H=im.width/2;const res=[];
 for(const [ox,oy] of [[0,0],[H,0],[0,H],[H,H]]){const c=document.createElement('canvas');c.width=c.height=H;const g=c.getContext('2d');g.drawImage(im,-ox,-oy);const d=g.getImageData(0,0,H,H),a=d.data;const seen=new Uint8Array(H*H);const st=[];for(let i=0;i<H;i++)st.push(i,(H-1)*H+i,i*H,i*H+H-1);
  while(st.length){const i=st.pop();if(seen[i])continue;const m=Math.min(a[i*4],a[i*4+1],a[i*4+2]);if(m<150)continue;seen[i]=1;a[i*4+3]=m>225?0:Math.round(255*(225-m)/75);if(m<=225){a[i*4]=a[i*4+1]=a[i*4+2]=30;continue}const x=i%H,y=i/H|0;if(x)st.push(i-1);if(x<H-1)st.push(i+1);if(y)st.push(i-H);if(y<H-1)st.push(i+H)}
  let x0=H,y0=H,x1=0,y1=0;for(let i=0;i<H*H;i++)if(a[i*4+3]>200){const x=i%H,y=i/H|0;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
  g.putImageData(d,0,0);const o=document.createElement('canvas');o.width=x1-x0+9;o.height=y1-y0+9;o.getContext('2d').drawImage(c,4-x0,4-y0);res.push(o.toDataURL().split(',')[1])}return res},src);
['look','point','yay','think'].forEach((n,i)=>fs.writeFileSync(`mascot/${n}.png`,Buffer.from(out[i],'base64')));await b.close();
