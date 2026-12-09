/**
 * 내 주식 데스크 · 팀원 관심종목 요청 폼 (Google Apps Script)
 *
 * 하는 일: Google 폼 + 응답 기록 시트를 만들고, 폼이 제출되면 GitHub(watch.yml)를 바로 실행해
 *          해당 팀원의 관심종목을 추가·제거합니다. 팀원은 GitHub 계정이 필요 없어요.
 *
 * 설정 (경원님이 PC에서 한 번만):
 *  1) https://script.google.com → [새 프로젝트] → 이 파일 내용을 통째로 붙여넣기 → 저장
 *  2) 왼쪽 ⚙ 프로젝트 설정 → 맨 아래 [스크립트 속성 추가]
 *       속성: GITHUB_TOKEN
 *       값:   my-stock-desk 저장소만 선택 + "Actions: Read and write" 권한의 fine-grained 토큰
 *  3) 위쪽 함수 선택에서 setup → [실행] → 권한 허용(내 Google 계정으로 폼·시트 만들기, 외부 요청)
 *  4) 실행 로그 맨 아래 "FORM_CONFIG {...}" 한 줄을 복사해서 Claude에게 전달
 *     (그 값을 config.json 에 넣으면 사이트 버튼이 이 폼을 미리 채워서 열어요)
 *
 * 토큰은 이 스크립트(경원님 계정)에만 저장되고 팀원·사이트에는 전달되지 않아요.
 */
const REPO = 'rnldlscircle/my-stock-desk';
const MEMBERS = ['최종익', '조경원', '윤혜주', '강예지', '김경림', '신채연', '장윤서', '홍지선'];
const ACTIONS = { '추가': 'add', '제거': 'remove', '보유 표시': 'owned', '보유 해제': 'unowned' };
const T = { member: '팀원', action: '작업', ticker: '티커', name: '표시 이름 (선택)', request: '요청번호 (자동)' };
const TICKER_RE = '^[A-Za-z0-9][A-Za-z0-9.\\-=^]{0,14}$';

function setup() {
  const form = FormApp.create('내 주식 데스크 · 관심종목 요청');
  form.setDescription('내 주식 데스크에서 버튼을 누르면 내용이 자동으로 채워져요. 확인 후 [제출]만 누르면 1~2분 뒤 반영됩니다.');
  form.setConfirmationMessage('✅ 접수됐어요! 1~2분 뒤 내 주식 데스크에 반영돼요. 이 창은 닫고 앱으로 돌아가세요.');
  form.setShowLinkToRespondAgain(false);
  // 회사 Google Workspace 계정이면 "같은 조직 사용자만 응답" 으로 제한 (개인 계정이면 건너뜀)
  try { form.setRequireLogin(true); Logger.log('🔒 같은 조직 계정만 응답 가능하도록 설정'); }
  catch (e) { Logger.log('ℹ 조직 계정이 아니라 응답 제한은 건너뜀 (링크를 아는 사람은 제출 가능)'); }

  const member = form.addListItem().setTitle(T.member).setChoiceValues(MEMBERS).setRequired(true);
  const action = form.addMultipleChoiceItem().setTitle(T.action).setChoiceValues(Object.keys(ACTIONS)).setRequired(true);
  const ticker = form.addTextItem().setTitle(T.ticker).setHelpText('예: NVDA, TSLA, 005930(국내 종목코드)').setRequired(true)
    .setValidation(FormApp.createTextValidation().requireTextMatchesPattern(TICKER_RE).setHelpText('영문·숫자 티커만 입력해 주세요').build());
  const name = form.addTextItem().setTitle(T.name).setHelpText('예: 테슬라 (화면 표시·한글 뉴스 검색어)');
  const req = form.addTextItem().setTitle(T.request).setHelpText('사이트가 진행 상황을 찾는 데 써요. 그대로 두세요.');

  const ss = SpreadsheetApp.create('내 주식 데스크 · 관심종목 요청 기록');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t)); // 재실행 시 중복 방지
  ScriptApp.newTrigger('onFormSubmit').forForm(form).onFormSubmit().create();

  // 미리 채운 링크에서 각 칸의 entry 번호 알아내기
  const pre = form.createResponse()
    .withItemResponse(member.createResponse(MEMBERS[0]))
    .withItemResponse(action.createResponse('추가'))
    .withItemResponse(ticker.createResponse('TICKER'))
    .withItemResponse(name.createResponse('NAME'))
    .withItemResponse(req.createResponse('REQ'))
    .toPrefilledUrl();
  const ids = {};
  pre.replace(/entry\.(\d+)=([^&]*)/g, (_, id, v) => { ids[decodeURIComponent(v.replace(/\+/g, ' '))] = `entry.${id}`; });
  const cfg = {
    url: form.getPublishedUrl(),
    entries: { member: ids[MEMBERS[0]], action: ids['추가'], ticker: ids.TICKER, name: ids.NAME, request: ids.REQ },
    labels: { add: '추가', remove: '제거', owned: '보유 표시', unowned: '보유 해제' },
  };
  Logger.log('폼 편집 화면: ' + form.getEditUrl());
  Logger.log('응답 기록 시트: ' + ss.getUrl());
  Logger.log('FORM_CONFIG ' + JSON.stringify(cfg));
  testToken();
}

/** 폼 제출 → 검증 → GitHub watch.yml 실행 */
function onFormSubmit(e) {
  const v = {};
  e.response.getItemResponses().forEach((r) => { v[r.getItem().getTitle()] = String(r.getResponse() ?? '').trim(); });
  const member = v[T.member];
  const act = ACTIONS[v[T.action]];
  const symbol = (v[T.ticker] || '').toUpperCase();
  const name = (v[T.name] || '').replace(/[<>"'`\\@]/g, '').slice(0, 30);
  const rid = (v[T.request] || '').replace(/[^a-z0-9]/gi, '').slice(0, 20) || 'form';
  if (!MEMBERS.includes(member) || !act || !new RegExp(TICKER_RE).test(symbol)) {
    console.warn('형식이 맞지 않는 요청이라 건너뜀', JSON.stringify(v));
    return;
  }
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/actions/workflows/watch.yml/dispatches`, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token_(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ ref: 'main', inputs: { action: act, symbol, name, member, request_id: rid } }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 204) throw new Error(`GitHub 실행 실패 ${res.getResponseCode()}: ${res.getContentText().slice(0, 200)}`);
  console.log(`✔ ${member} · ${act} ${symbol} 요청 전달 (${rid})`);
}

/** 토큰이 이 저장소의 Actions에 접근 가능한지 확인 */
function testToken() {
  const res = UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/actions/workflows/watch.yml`, {
    headers: { Authorization: 'Bearer ' + token_(), Accept: 'application/vnd.github+json' }, muteHttpExceptions: true,
  });
  Logger.log(res.getResponseCode() === 200 ? '✅ GitHub 토큰 정상' : `⚠ GitHub 토큰 확인 실패 (${res.getResponseCode()}) · 권한: Actions Read and write, 저장소: my-stock-desk`);
}

function token_() {
  const t = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!t) throw new Error('스크립트 속성 GITHUB_TOKEN 이 없어요 (⚙ 프로젝트 설정 → 스크립트 속성)');
  return t;
}
