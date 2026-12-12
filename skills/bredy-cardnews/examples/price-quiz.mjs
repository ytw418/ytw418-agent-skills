// 채택된 본보기(2026-12-12 크레 가격 퀴즈 8장 + 300개 축하). 숫자·분양글 id 는 그날 것이니 다시 세서 바꾼다.
export default ({page,m,pic,small,phone,bars})=>({
'01':page(`<div class="t"><h1>하나는 5만원,<br><em>하나는 130만원</em></h1><p class="s">둘 다 크레스티드 게코예요. 130만원은 누구일까요?</p></div>
 ${pic(3360,90,540,435,600,'<span class="ab">A</span>','50% 45%')}${pic(9517,555,540,435,600,'<span class="ab">B</span>','50% 40%')}${m('think',250,415,985,0)}`),
'02':page(`<div class="t"><h1>정답은 B,<br><em>130만원</em>이에요</h1><p class="s">무늬·혈통·크기가 다르면 값도 이만큼 달라져요</p></div>
 ${pic(9517,90,540,580,620,'<div style="position:absolute;left:22px;bottom:22px;background:#fff;border-radius:20px;padding:14px 24px;font-size:34px;font-weight:700">B · 트라이 수컷 <span style="color:#F0600A;font-weight:800">130만원</span></div>','50% 40%')}
 ${pic(3360,700,540,290,330,'','50% 45%')}<div style="position:absolute;left:700px;top:888px;font-size:32px;font-weight:700;line-height:1.4">A · 크림시클 수컷<br><span style="color:#F0600A;font-weight:800">5만원</span></div>${m('point',250,735,985,0)}`),
'03':page(`<div class="t"><h1>분양글 134개 중<br><em>61개가 5만원 이하</em></h1><p class="s">브리디에 올라온 크레스티드 게코 가격을 세어 봤어요</p></div>
 ${bars([['5만원까지',61],['10만원까지',19],['30만원까지',30],['100만원까지',19],['그 위로',5]])}
 ${m('look',270,735,945,0)}<div class="foot">2026년 12월 12일 분양 중인 유료 분양글 기준<br>여러 마리 묶음 글은 뺐어요</div>`),
'04':page(`<div class="t"><h1>5만원 안에서<br><em>이런 아이들</em> 만나요</h1></div>
 ${small(5105,'팬텀 릴리','2만원',90,470,'50% 48%')}${small(10119,'헷아잔틱','3만원',555,470,'40% 50%')}${small(10115,'릴리화이트','5만원',90,830,'50% 50%')}${small(9880,'세잔틱','5만원',555,830,'50% 42%')}
 <div class="foot">브리디 회원이 올린 분양글 사진 · 먼저 분양될 수 있어요</div>`),
'05':page(`<div class="t"><div class="tag"><b>01</b>예산으로 찾기</div><h1>쓸 수 있는 만큼만<br><em>걸러서 봐요</em></h1></div>
 ${phone('list',165,585,720,-4,[[93,158,84,36],[283,155,100,44]],[['가격 낮은순',-50,202],['5만원까지 필터',228,106]])}${m('look',250,800,1065,0)}`),
'06':page(`<div class="t"><div class="tag"><b>02</b>분양자 보기</div><h1>거래 몇 번 했는지<br><em>먼저 봐요</em></h1></div>
 ${phone('detail',165,585,720,4,[[64,120,200,30]],[['거래 완료 · 동네',150,160]],400)}${m('point',240,825,935,0)}`),
'07':page(`<div class="t"><div class="tag"><b>03</b>사육 가이드</div><h1>크레는<br><em>15~20년 살아요</em></h1><p class="s">데려오기 전에 온도·먹이부터 읽어 보세요</p></div>
 ${phone('guide',165,665,720,-4,[[106,67,70,30],[106,327,70,30]],[['수명',188,65],['온도',188,325]],165)}${m('think',220,835,1050,0)}`),
'08':page(`<div class="t"><h1 style="font-size:124px">첫 크레라면<br><em>얼마까지?</em></h1><p class="s" style="font-size:42px">생각하는 예산, 댓글로 알려 주세요</p></div>
 ${m('yay',560,260,580,0)}<div style="position:absolute;left:90px;right:90px;top:1180px;text-align:center;font-size:38px;font-weight:700">앱스토어·플레이스토어에서 <span style="color:#F0600A">브리디</span> 검색</div>`),
'milestone-300':page(`${[[150,330,20],[205,520,-30],[120,600,45],[900,310,-25],[945,470,30],[880,590,-10],[225,215,60],[800,235,35]].map(([x,y,a],k)=>`<span style="position:absolute;left:${x}px;top:${y}px;width:34px;height:15px;border-radius:4px;background:${['#F0600A','#2A1A10','#E3A06E'][k%3]};transform:rotate(${a}deg)"></span>`).join('')}
 <div class="t" style="text-align:center"><h1 style="font-size:84px">브리디 분양글</h1><h1 style="font-size:330px;line-height:1;color:#F0600A">300</h1><h1 style="font-size:84px">개를 넘었어요</h1></div>
 ${pic(5105,90,760,435,400,'','50% 48%')}${pic(9517,555,760,435,400,'','50% 35%')}${m('yay',400,340,785,0)}
 <div style="position:absolute;left:90px;right:90px;top:1215px;text-align:center;font-size:42px;font-weight:700">한 마리씩 올려 주신 분양자분들, <span style="color:#F0600A">고맙습니다</span></div>`),
});
