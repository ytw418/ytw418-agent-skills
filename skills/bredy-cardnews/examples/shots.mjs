import { chromium } from '/Users/yoonseongjun/Desktop/pro/bredy-marketing/node_modules/playwright-core/index.mjs';
const b=await chromium.launch(); const c=await b.newContext({viewport:{width:390,height:800},deviceScaleFactor:3,isMobile:true,hasTouch:true,locale:'ko-KR'}); const p=await c.newPage();
const cat=encodeURIComponent('크레스티드 게코');
for (const [n,u,keys] of [['list',`/products?category=${cat}&sort=priceAsc&minPrice=20000&maxPrice=50000`,['가격 낮은순','전국','필터']],['detail','/products/10115',['거래 완료','브리디 1','채팅하기','50,000원','동네']],['guide','/guide/'+encodeURIComponent('크레스티드-게코'),['15~20년','21~26','입문','한눈에 보기']]]) {
  await p.goto('https://bredy.app'+u,{waitUntil:'networkidle'}).catch(()=>{}); await p.waitForTimeout(2000);
  await p.evaluate((n)=>{
    const texts=()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const r=[];let x;while(x=w.nextNode())r.push(x);return r};
    const hide=(t,max)=>{for(const x of texts())if(x.textContent.includes(t)){let e=x.parentElement;while(e.parentElement&&e.parentElement.offsetHeight<max)e=e.parentElement;e.style.display='none'}};
    hide('앱에서 더 빠르게',90);hide('분양글은 여기서',60);hide('이 자리에',160);
    for(const x of texts())if(/\p{Extended_Pictographic}/u.test(x.textContent))x.textContent=x.textContent.replace(/[\p{Extended_Pictographic}️]/gu,'').trim();
    // 다른 회원 닉네임·프로필 사진 흐리게
    for(const s of document.querySelectorAll('span.truncate.text-app-muted,span'))if(s.className==='min-w-0 truncate'||s.matches('span.truncate.text-app-muted'))s.style.filter='blur(6px)';
    for(const im of document.querySelectorAll('img')){const r=im.getBoundingClientRect();if(r.width>0&&r.width<=52&&r.top>60)im.style.filter='blur(6px)'}
    if(n==='detail')for(const x of texts())if(x.textContent.includes('거래 완료')||x.textContent.includes('개월차')){let e=x.parentElement;const q=e.previousElementSibling||e.parentElement.previousElementSibling;if(q)q.style.filter='blur(6px)'}
    for(const x of texts())if(x.textContent.includes('거래 완료'))for(let e=x.parentElement;e&&e!==document.body;e=e.parentElement)e.style.filter='none';
    if(n==='guide'){const h=texts().find(x=>x.textContent.trim()==='한눈에 보기');if(h)window.scrollTo(0,h.parentElement.getBoundingClientRect().top+scrollY-190)}
  },n);
  await p.waitForTimeout(700); await p.screenshot({path:`shots/${n}.png`});
  console.log('##',n,p.url(),(await p.evaluate(()=>document.body.innerText)).replace(/\n+/g,' / ').slice(0,500));
  console.log(JSON.stringify(await p.evaluate(k=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let x;const r=[];while(x=w.nextNode()){const t=x.textContent.trim();if(k.some(q=>t.includes(q))){const g=document.createRange();g.selectNodeContents(x);const b=g.getBoundingClientRect();if(b.width&&b.top>0&&b.top<800)r.push([t.slice(0,20),b.x|0,b.y|0,b.width|0,b.height|0])}}return r},keys)));
}
await b.close();
