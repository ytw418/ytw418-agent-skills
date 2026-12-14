// 한 분류의 분양 중인 유료 분양글을 세고 후보를 보여 준다. node prices.mjs "크레스티드 게코" → 가격대별 개수 + 목록, pick.jpg(사진 고르기)
import { chromium } from '/Users/yoonseongjun/Desktop/pro/bredy-marketing/node_modules/playwright-core/index.mjs';
const cat=process.argv[2];if(!cat)throw new Error('사용법: node prices.mjs <분류>');
const all=new Map();
for(let page=1;;page++){const r=await fetch('https://bredy.app/api/products?'+new URLSearchParams({page,size:50,category:cat,sort:'latest'}));if(!r.ok)throw new Error(`분양글 조회 실패 ${r.status}`);const {products=[]}=await r.json();if(!products.length)break;for(const p of products)all.set(p.id,p)}
const L=[...all.values()].filter(p=>p.status==='판매중'&&!p.isSold&&p.productType==='생물'&&p.dealType==='sale'&&p.price>0&&p.category===cat).sort((a,b)=>a.price-b.price);
const edge=[0,5e4,1e5,3e5,1e6,Infinity];
console.log(`${cat} 유료 분양글 ${L.length}개 · 분양자 ${new Set(L.map(p=>p.userId)).size}명 (묶음 글은 아래 목록에서 보고 빼기)`);
edge.slice(1).forEach((e,i)=>console.log(`${edge[i]}원 초과 ~ ${e}원: ${L.filter(p=>p.price>edge[i]&&p.price<=e).length}개`));
for(const p of L)console.log(p.id,p.price,p.name.slice(0,40),'|',p.createdAt.slice(0,10),'| 사진',p.photos.length);
const pick=L.filter(p=>p.photos.length);
const b=await chromium.launch(),p=await b.newPage({viewport:{width:1400,height:800}});
await p.setContent(`<body style="margin:0;font:14px sans-serif;display:grid;grid-template-columns:repeat(10,1fr)">${pick.map(x=>`<div><img src="https://imagedelivery.net/OvWZrAz6J6K7n9LKUH5pKw/${x.photos[0]}/public" style="width:138px;height:138px;object-fit:contain;background:#ddd"><br>${x.id} · ${x.price/1e4}만</div>`).join('')}`,{waitUntil:'load',timeout:120000});
await p.screenshot({path:'pick.jpg',type:'jpeg',quality:75,fullPage:true});await b.close();
