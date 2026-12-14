const conf=[[150,330,20],[205,520,-30],[120,600,45],[900,310,-25],[945,470,30],[880,590,-10],[225,215,60],[800,235,35]].map(([x,y,a],k)=>`<span style="position:absolute;left:${x}px;top:${y}px;width:34px;height:15px;border-radius:4px;background:${['#F0600A','#2A1A10','#E3A06E'][k%3]};transform:rotate(${a}deg)"></span>`).join('');
const q=(pic,id,l,x,y,pos)=>pic(id,x,y,435,370,`<span class="ab">${l}</span>`,pos);
export default ({page,m,pic,small})=>({
'01':page(`<div class="t"><h1>이 중에 하나는<br><em>500원이에요</em></h1><p class="s">브리디에 진짜 올라와 있는 분양글이에요</p></div>
 ${q(pic,10620,'A',90,545)}${q(pic,11260,'B',555,545)}${q(pic,11258,'C',90,935)}${q(pic,90,'D',555,935)}`),
'02':page(`<div class="t"><h1>정답은 D,<br><em>한 마리 500원</em></h1><p class="s">공벌레처럼 생긴 등각류, 게스트로이예요</p></div>
 ${pic(90,90,540,580,620,'')}<div style="position:absolute;left:705px;top:560px;font-size:36px;font-weight:700;line-height:1.35">A 베타<br><span style="color:#F0600A;font-weight:800">3만원</span><br><br>B 팩맨<br><span style="color:#F0600A;font-weight:800">15만원</span><br><br>C 타란튤라<br><span style="color:#F0600A;font-weight:800">6만원</span></div>${m('point',250,735,985,0)}
 <div class="foot">2026년 12월 14일 분양글 가격 · 택배비는 따로예요</div>`),
'03':page(`<div class="t"><h1>크레 말고도<br><em>1만원 안에</em> 있어요</h1></div>
 ${small(98,'블랙안시','1천원',90,470)}${small(20,'구피','3천원',555,470)}${small(8205,'장수풍뎅이 애벌레','3천원',90,830)}${small(1107,'골든 라미네지','8천원',555,830)}
 <div class="foot">한 마리 가격이에요 · 장수풍뎅이 애벌레는 3마리씩 분양해요<br>브리디 회원이 올린 사진 · 먼저 분양될 수 있어요</div>`),
'04':page(`${conf}<div class="t" style="text-align:center"><h1 style="font-size:84px">브리디 분양글</h1><h1 style="font-size:330px;line-height:1;color:#F0600A">300</h1><h1 style="font-size:84px">개를 넘었어요</h1></div>
 ${pic(5105,90,760,435,400,'','50% 48%')}${pic(9517,555,760,435,400,'','50% 35%')}${m('yay',400,340,785,0)}
 <div style="position:absolute;left:90px;right:90px;top:1215px;text-align:center;font-size:42px;font-weight:700">한 마리씩 올려 주신 분양자분들, <span style="color:#F0600A">고맙습니다</span></div>`),
'05':page(`<div class="t"><h1 style="font-size:124px">A B C D 중에<br><em>누가 제일 끌려요?</em></h1><p class="s" style="font-size:42px">댓글로 하나만 골라 주세요</p></div>
 ${m('think',560,260,580,0)}<div style="position:absolute;left:90px;right:90px;top:1180px;text-align:center;font-size:38px;font-weight:700">앱스토어·플레이스토어에서 <span style="color:#F0600A">브리디</span> 검색</div>`),
});
