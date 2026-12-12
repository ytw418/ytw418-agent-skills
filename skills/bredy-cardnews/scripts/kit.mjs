// 브리디 카드뉴스(1080×1350). 작업 폴더에서 node kit.mjs deck.mjs → out/*.png + out/overview.png
// deck.mjs 는 export default (도구) => ({'01': page(...), ...}). 사진 photos/<분양글 id>.jpg 는 없으면 받아 온다. 마스코트는 스킬 assets.
import fs from 'fs'; import { chromium } from '/Users/yoonseongjun/Desktop/pro/bredy-marketing/node_modules/playwright-core/index.mjs';
const H=process.cwd(), M='/Users/yoonseongjun/Desktop/pro/bredy-marketing/assets';
const JUA='/System/Library/AssetsV2/com_apple_MobileAsset_Font7/5b2f5f0b003344b2c67ce463e76d2485bb43d054.asset/AssetData/BMJua-Regular.otf';
const f=p=>`file://${H}/${p}`, MASCOT=new URL('../assets/mascot/',import.meta.url).href;
const css=`@font-face{font-family:J;src:url("file://${JUA}")}${[['Medium',500],['Bold',700],['ExtraBold',800]].map(([n,w])=>`@font-face{font-family:P;font-weight:${w};src:url("file://${M}/fonts/Pretendard-${n}.otf")}`).join('')}
*{margin:0;box-sizing:border-box}body{width:1080px;height:1350px;position:relative;overflow:hidden;background:#FFEBD9;font-family:P;color:#2A1A10;word-break:keep-all;letter-spacing:-.015em}
.logo{position:absolute;left:90px;top:84px;display:flex;align-items:center;gap:14px;font:400 40px J}.logo img{width:52px;height:52px;border-radius:13px}
.t{position:absolute;left:90px;right:90px;top:176px}.tag{display:inline-flex;align-items:center;gap:14px;background:#2A1A10;color:#fff;font-weight:700;font-size:32px;padding:10px 26px 10px 12px;border-radius:99px;margin-bottom:24px}.tag b{background:#FF6F0F;border-radius:99px;padding:3px 14px;font-variant-numeric:tabular-nums}
h1{font:400 108px/1.13 J;letter-spacing:-.025em}h1 em{font-style:normal;color:#F0600A}.s{font-size:41px;font-weight:500;line-height:1.45;color:#6B5A4E;margin-top:20px}
.m{position:absolute}.ph{position:absolute;background:#17171A;border-radius:74px;padding:17px}.ph .scr{border-radius:58px;overflow:hidden;position:relative;background:#fff}.ph img{display:block;width:100%}
.c{position:absolute;display:flex;align-items:center;gap:12px;background:#F0600A;color:#fff;font-weight:800;font-size:33px;padding:12px 26px 12px 12px;border-radius:99px;white-space:nowrap;border:5px solid #FFEBD9}.c i{font-style:normal;background:#fff;color:#F0600A;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-size:28px}
.box{position:absolute;border:6px solid #F0600A;border-radius:18px}
.pic{position:absolute;border-radius:36px;overflow:hidden;background:#ddd}.pic img{width:100%;height:100%;object-fit:cover;display:block}
.ab{position:absolute;left:24px;top:24px;width:92px;height:92px;border-radius:50%;background:#fff;display:grid;place-items:center;font:400 58px J}
.foot{position:absolute;left:90px;right:90px;bottom:64px;font-size:27px;font-weight:500;color:#8A7464}`;
const logo=`<div class="logo"><img src="file://${M}/logo.png">브리디</div>`;
const m=(n,w,x,y,r=0,flip=0)=>`<img class="m" src="${MASCOT}${n}.png" style="width:${w}px;height:${Math.round(w*.95)}px;object-fit:contain;left:${x}px;top:${y}px;transform:rotate(${r}deg)${flip?' scaleX(-1)':''}">`;
const page=(body,bg='')=>`<html><head><meta charset="utf-8"><style>${css}${bg}</style></head><body>${logo}${body}</body></html>`;
const ids=new Set();
const pic=(id,x,y,w,h,inner='',pos='50% 50%')=>(ids.add(id),`<div class="pic" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><img src="${f(`photos/${id}.jpg`)}" style="object-position:${pos}">${inner}</div>`);
// 폰: 화면 좌표(390×800) 를 그대로 쓰는 강조 상자·이름표
const phone=(shot,x,y,w,rot,boxes,labels,up=0)=>{const k=(w-34)/390;return `<div class="ph" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg)"><div class="scr"><img style="margin-top:${-up*k}px" src="${f(`shots/${shot}.png`)}"></div>${boxes.map(([a,b,c,d])=>`<div class="box" style="left:${17+a*k}px;top:${17+b*k}px;width:${c*k}px;height:${d*k}px"></div>`).join('')}${labels.map(([t,a,b],i)=>`<div class="c" style="left:${17+a*k}px;top:${17+b*k}px"><i>${i+1}</i>${t}</div>`).join('')}</div>`};
const small=(id,name,price,x,y,pos)=>pic(id,x,y,435,330,`<div style="position:absolute;left:18px;bottom:18px;background:#fff;border-radius:18px;padding:10px 20px;font-size:30px;font-weight:700">${name} <span style="color:#F0600A;font-weight:800">${price}</span></div>`,pos);
// 가로 막대: [['5만원까지',61],…] 첫 줄이 강조색. 가장 큰 값이 525px
const bars=(rows,y=560)=>{const k=525/Math.max(...rows.map(r=>r[1]));return `<div style="position:absolute;left:90px;right:90px;top:${y}px">${rows.map(([l,n],i)=>`<div style="display:flex;align-items:center;height:112px"><span style="width:206px;font-size:35px;font-weight:700">${l}</span><span style="height:70px;width:${n*k}px;background:${i?'#E3C4AC':'#F0600A'};border-radius:14px"></span><span style="margin-left:18px;font:400 ${i?44:60}px J;color:${i?'#2A1A10':'#F0600A'}">${n}개</span></div>`).join('')}</div>`};
const deck=process.argv[2];if(!deck)throw new Error('사용법: node kit.mjs <deck.mjs>');
const S=(await import(`file://${fs.realpathSync(deck)}`)).default({page,m,pic,small,phone,bars});
fs.mkdirSync('photos',{recursive:true});
for(const id of ids){if(fs.existsSync(`photos/${id}.jpg`))continue;const j=await(await fetch(`https://bredy.app/api/products/${id}`)).json(),ph=(j.product??j).photos?.[0];if(!ph)throw new Error(`분양글 ${id} 사진 없음`);
 const r=await fetch(`https://imagedelivery.net/OvWZrAz6J6K7n9LKUH5pKw/${ph}/public`);if(!r.ok)throw new Error(`분양글 ${id} 사진 ${r.status}`);fs.writeFileSync(`photos/${id}.jpg`,Buffer.from(await r.arrayBuffer()))}
fs.mkdirSync('out',{recursive:true});const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1350}});
for(const [n,h] of Object.entries(S)){fs.writeFileSync('tmp.html',h);await p.goto(f('tmp.html'));await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:`out/${n}.png`})}
await p.setViewportSize({width:2700,height:1370});fs.writeFileSync('tmp.html',`<body style="margin:0;background:#fff;display:grid;grid-template-columns:repeat(5,1fr);gap:10px;padding:10px">${Object.keys(S).map(n=>`<img src="out/${n}.png" style="width:100%">`).join('')}</body>`);
await p.goto(f('tmp.html'));await p.screenshot({path:'out/overview.png'});fs.rmSync('tmp.html');await b.close();
