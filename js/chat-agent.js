/* ============================================================
   SafeWalk v2.5.0 — chat-agent.js

   Worker AI 중심 Agent Router

   오늘 날씨는 Open-Meteo 실데이터로 처리하고, 그 밖의 질문은 Workers AI가 판단한다.

   Worker 판단 결과
   ├─ 일반 질문
   │    → AI 답변
   │
   ├─ 길찾기
   │    → 기존 chat.js
   │    → VWorld 실제 장소 검색
   │
   └─ 가까운 안전시설
        → 기존 chat-facility.js
        → GPS + SafeMap 실제 공공데이터

   중요:
   - AI는 좌표를 만들지 않는다.
   - AI는 시설명을 추측하지 않는다.
   - AI는 "무슨 기능을 실행할지"만 판단한다.
   ============================================================ */


/* ============================================================
   설정
   ============================================================ */

const SAFEWALK_AGENT_HISTORY_TURNS = 8;

const SAFEWALK_AGENT_HISTORY_MAX_MESSAGES =
  SAFEWALK_AGENT_HISTORY_TURNS * 2;

const SAFEWALK_AGENT_HISTORY_ITEM_MAX = 1200;


/* ============================================================
   대화 History
   ============================================================ */

let safeWalkAgentHistory = [];


/* ============================================================
   최근 시설 조회 결과

   AI에 좌표는 보내지 않는다.
   이름/거리/종류 정도만 대화 맥락으로 보관한다.
   ============================================================ */

let safeWalkAgentLastFacilityResults = [];


/* ============================================================
   문자열 정리
   ============================================================ */

function safeWalkAgentCleanText(value){

  return String(value || '')

    .replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
      ' '
    )

    .replace(
      /\s+/g,
      ' '
    )

    .trim()

    .slice(
      0,
      SAFEWALK_AGENT_HISTORY_ITEM_MAX
    );

}


/* ============================================================
   History 저장
   ============================================================ */

function safeWalkAgentRemember(
  role,
  content
){

  if(
    role !== 'user' &&
    role !== 'assistant'
  ){
    return;
  }


  const text =
    safeWalkAgentCleanText(
      content
    );


  if(!text){
    return;
  }


  safeWalkAgentHistory.push({

    role,

    content:text

  });


  if(
    safeWalkAgentHistory.length >
    SAFEWALK_AGENT_HISTORY_MAX_MESSAGES
  ){

    safeWalkAgentHistory =
      safeWalkAgentHistory.slice(
        -SAFEWALK_AGENT_HISTORY_MAX_MESSAGES
      );

  }

}


function safeWalkAgentRememberTurn(
  userText,
  assistantText
){

  safeWalkAgentRemember(
    'user',
    userText
  );


  safeWalkAgentRemember(
    'assistant',
    assistantText
  );

}


/* ============================================================
   Worker용 History
   ============================================================ */

function safeWalkAgentGetHistory(){

  return safeWalkAgentHistory

    .slice(
      -SAFEWALK_AGENT_HISTORY_MAX_MESSAGES
    )

    .map(
      item=>({

        role:item.role,

        content:item.content

      })
    );

}


/* ============================================================
   History 초기화

   필요하면 콘솔에서:
   clearSafeWalkAgentHistory()
   ============================================================ */

function clearSafeWalkAgentHistory(){

  safeWalkAgentHistory = [];

  safeWalkAgentLastFacilityResults = [];

}


window.clearSafeWalkAgentHistory =
  clearSafeWalkAgentHistory;


/* ============================================================
   chat-facility.js 결과 가로채기

   실제 시설 데이터가 나온 뒤
   다음 대화에서

   "그중 어디가 제일 가까워?"
   "아까 찾은 곳이 뭐였지?"

   같은 질문을 이해하도록 결과 이름을 기억한다.
   ============================================================ */

if(
  typeof swAppendFacilityResults ===
  'function'
){

  const safeWalkBaseAppendFacilityResults =
    swAppendFacilityResults;


  swAppendFacilityResults =
    function(
      results,
      command
    ){

      safeWalkAgentLastFacilityResults =

        Array.isArray(results)

          ?results.map(
              item=>({

                key:
                  String(
                    item?.key ||
                    ''
                  ),

                name:
                  String(
                    item?.name ||
                    ''
                  ),

                addr:
                  String(
                    item?.addr ||
                    ''
                  ),

                distanceM:
                  Number(
                    item?.distanceM
                  )

              })
            )

          :[];


      return safeWalkBaseAppendFacilityResults(

        results,

        command

      );

    };

}


/* ============================================================
   시설 종류 라벨
   ============================================================ */

function safeWalkAgentFacilityLabel(key){

  switch(key){

    case 'police':
      return '치안시설';

    case 'bell':
      return '안전비상벨';

    case 'child_house':
      return '어린이안전지킴이집';

    case 'cctv':
      return 'CCTV';

    default:
      return '안전시설';

  }

}


/* ============================================================
   거리 표시
   ============================================================ */

function safeWalkAgentDistanceText(value){

  const distance =
    Number(value);


  if(
    !Number.isFinite(distance)
  ){
    return '';
  }


  if(
    distance < 1000
  ){

    return (
      Math.round(distance) +
      'm'
    );

  }


  return (
    (
      distance /
      1000
    ).toFixed(1) +
    'km'
  );

}


/* ============================================================
   실제 시설 결과를 AI History용 문장으로 변환

   좌표는 절대 넣지 않는다.
   ============================================================ */

function safeWalkAgentBuildFacilityHistory(outcome){
  if(outcome?.status==='location_error')return '현재 GPS 위치를 확인하지 못해 안전시설 조회를 실행하지 못했습니다. 주변 안전시설 유무는 확인되지 않았습니다.';
  if(!outcome||!['ok','partial'].includes(outcome.status))return '안전시설 조회에 실패했습니다. 주변 안전시설이 없다는 뜻이 아니며 안전시설 유무는 확인되지 않았습니다.';
  if(outcome.status==='partial'&&!safeWalkAgentLastFacilityResults.length)return '일부 안전시설 조회에 실패했고 나머지 조회 범위에서는 요청한 안전시설을 찾지 못했습니다. 안전시설 유무를 확정할 수 없습니다.';

  const results =
    safeWalkAgentLastFacilityResults;


  if(
    !Array.isArray(results) ||
    !results.length
  ){

    return (
      'SafeWalk가 현재 위치 주변의 실제 공공데이터를 조회했지만 ' +
      '요청한 안전시설을 찾지 못했습니다.'
    );

  }


  const items =
    results.map(
      item=>{

        const label =
          safeWalkAgentFacilityLabel(
            item.key
          );


        const distance =
          safeWalkAgentDistanceText(
            item.distanceM
          );


        let text =
          label +
          ': ' +
          (
            item.name ||
            '안전시설명 미상'
          );


        if(distance){

          text +=
            ' · 현재 위치에서 직선거리 약 ' +
            distance;

        }


        if(item.addr){

          text +=
            ' · ' +
            item.addr;

        }


        return text;

      }
    );


  return (
    (outcome.status==='partial'?'일부 자료만 조회되었습니다. 가장 가까운 안전시설이라고 단정할 수 없습니다. ':'') +
    'SafeWalk가 현재 위치 기준 SafeMap 공공데이터를 직접 조회한 결과: ' +
    items.join(' / ')
  );

}


/* ============================================================
   Worker facility action → chat-facility.js command
   ============================================================ */

function safeWalkAgentMakeFacilityCommand(
  action,
  originalMessage
){

  if(
    !action ||
    action.type !== 'facility'
  ){

    return null;

  }


  const type =
    String(
      action.facilityType ||
      ''
    );


  let keys;


  switch(type){

    case 'police':

      keys = [
        'police'
      ];

      break;


    case 'bell':

      keys = [
        'bell'
      ];

      break;


    case 'child_house':

      keys = [
        'child_house'
      ];

      break;


    case 'cctv':

      keys = [
        'cctv'
      ];

      break;


    case 'all':

      keys = [
        'police',
        'bell',
        'child_house',
        'cctv'
      ];

      break;


    default:

      return null;

  }


  let policeSubtype = null;


  if(
    type === 'police'
  ){

    const subtype =
      String(
        action.policeSubtype ||
        ''
      );


    if(
      subtype === '경찰서' ||
      subtype === '지구대' ||
      subtype === '파출소'
    ){

      policeSubtype =
        subtype;

    }

  }


  return {

    keys,

    generic:
      type === 'all',

    policeSubtype,

    originalMessage:
      originalMessage

  };

}


/* ============================================================
   Worker route action 정리

   기존 chat.js 함수 사용
   ============================================================ */

function safeWalkAgentMakeRouteCommand(
  action,
  originalMessage
){

  if(
    !action ||
    action.type !== 'route'
  ){

    return null;

  }


  if(
    typeof normalizeWorkerRouteAction !==
    'function'
  ){

    return null;

  }


  return normalizeWorkerRouteAction(

    action,

    originalMessage

  );

}


/* ============================================================
   Worker 호출
   ============================================================ */

async function safeWalkAgentCallWorker(
  message,
  signal
){

  const response =
    await fetch(

      CHAT_API_URL,

      {

        method:
          'POST',

        headers:{
          'Content-Type':
            'application/json'
        },

        body:
          JSON.stringify({

            message,

            history:
              safeWalkAgentGetHistory(),

            context:
              getSafeWalkChatContext()

          }),

        signal

      }

    );


  const raw =
    await response.text();


  let data;


  try{

    data =
      JSON.parse(
        raw
      );

  }

  catch(error){

    throw new Error(
      'AI 서버가 올바른 JSON을 반환하지 않았습니다.'
    );

  }


  if(
    !response.ok ||
    !data ||
    data.ok !== true
  ){

    throw new Error(

      data?.error ||

      (
        'AI 요청 실패: HTTP ' +
        response.status
      )

    );

  }


  if(typeof data.answer==='string'){
    data.answer=data.answer.replace(/<(think|analysis|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'').trim();
  }
  if(!data.action||!['none','route','facility'].includes(data.action.type))throw new Error('AI 명령 형식이 올바르지 않습니다.');
  if(data.action.type==='none'&&(typeof data.answer!=='string'||!data.answer))throw new Error('AI 답변을 확인하지 못했습니다.');
  return data;

}


/* ============================================================
   기존 sendChatMessage 최종 교체

   중요:
   여기서는 parseChatRouteCommand()
   swParseNearbyFacilityCommand()

   둘 다 호출하지 않는다.

   날씨 질문은 chat-weather.js가 먼저 처리하고 나머지는 AI Worker에게 묻는다.
   ============================================================ */

function isCurrentRouteAssessmentQuestion(message){
  // 전체 문장이 현재 경로의 평가를 요청할 때만 처리한다.
  const q=message.toLowerCase().replace(/[.!?。！？]+$/u,'').trim();
  return /^(?:현재|지금|이번|이|내|제|지금의)\s*(?:보행\s*)?(?:경로|길)(?:의|는|은)?\s*(?:(?:안전\s*)?시설\s*)?(?:접근성\s*)?(?:평가(?:\s*결과)?|점수|결과)(?:를|을|가|는|은)?\s*(?:(?:설명|알려)\s*(?:해\s*)?(?:주(?:세요|실래요)|줘(?:요)?)|몇\s*점(?:인가요|이야|이에요)?|어때(?:요)?)?$/u.test(q) ||
    /^(?:현재|이번|이)\s*경로\s*설명(?:해\s*(?:주세요|줘))?$/u.test(q) ||
    /^(?:please )?(?:explain|show|what is|what's) (?:the )?(?:(?:safety )?(?:infrastructure|facility) accessibility (?:result|assessment|score) for (?:my|the|this) (?:current )?route|(?:my|the|this) (?:current )?route(?:'s)? (?:accessibility )?(?:score|assessment))$/.test(q);
}

function currentRouteAssessmentReply(english){
  const a=typeof currentRouteAssessment==='undefined'?null:currentRouteAssessment;
  const say=(ko,en)=>english?en:ko;
  if(!a)return say('설명할 경로가 아직 없습니다. 출발지와 목적지를 선택한 뒤 길찾기를 실행해 주세요.',
    'There is no route to explain yet. Select an origin and destination, then get directions.');
  if(a.state==='loading')return say('현재 경로와 주변 안전시설을 조회하고 있습니다. 계산이 끝난 뒤 다시 눌러 주세요.',
    'The route and nearby safety facilities are being checked. Ask again when the calculation finishes.');
  if(a.state==='fallback')return say('보행 경로를 확인하지 못해 안전시설 접근성을 평가하지 않았습니다. 지도에 나온 점선은 두 지점을 이은 참고선입니다. 길찾기를 다시 실행해 주세요.',
    'No walking route was found, so there is no accessibility score. The dotted line only connects the endpoints. Try getting directions again.');
  if(a.state!=='scored')return say('보행 경로는 찾았지만 안전시설 조회에 실패해 점수를 계산할 수 없습니다. 안전시설이 0곳이라는 뜻은 아닙니다. 길찾기를 다시 실행해 주세요.',
    'The walking route was found, but safety-facility data could not be retrieved. An unavailable score does not mean zero safety facilities. Try getting directions again.');
  const s=a.safety;
  const labels=english?['Police facilities','CCTV','Emergency bells','Child safety houses']:
    ['치안시설','CCTV','안전비상벨','아동안전지킴이집'];
  const names={police:labels[0],cctv:labels[1],bell:labels[2],child_house:labels[3]};
  const lines=[say('현재 경로의 안전시설 접근성은 '+s.score+'/100점입니다.',
    'The safety infrastructure accessibility score for this route is '+s.score+'/100.'),
    say('경로에서 '+s.radiusM+'m 이내에 조회된 안전시설은 '+s.total+'곳입니다.',
        s.total+' safety facilities were found within '+s.radiusM+' m of the route.'),''];
  for(const k of FACILITY_SCORE_ORDER){
    const pts=Number(s.scoreByKey[k].toFixed(2)), cap=FACILITY_SCORE_CONFIG[k].cap;
    lines.push(say('• '+names[k]+': '+s.countsByKey[k]+'곳 · '+pts+'/'+cap+'점',
      '• '+names[k]+': '+s.countsByKey[k]+' · '+pts+'/'+cap+' points'));
  }
  lines.push('',say('안전시설과 경로 사이의 거리에 따라 점수를 반영합니다. 안전시설별 상한을 적용한 합계를 반올림한 원점수는 '+s.facilityScore+'/'+FACILITY_TOTAL_CAP+'점입니다.',
    'Points depend on how close each safety facility is to the route. After applying the category caps and rounding the total, the raw score is '+s.facilityScore+'/'+FACILITY_TOTAL_CAP+'.'));
  if(a.partial)lines.push(say('일부 자료만 조회되어 안전시설 수와 점수가 실제보다 낮을 수 있습니다.',
    'Only part of the safety-facility data was available, so counts and points may be understated.'));
  lines.push(say('이 점수는 공공데이터에 등록된 안전시설의 접근성을 나타내며, 범죄 위험이나 안전 확률을 뜻하지 않습니다.',
    'This score describes access to safety facilities in the public data. It is not a measure of crime risk or the probability of safety.'));
  return lines.join('\n');
}

sendChatMessage =
  async function(){


    if(chatBusy){
      return;
    }


    const input =
      document.getElementById(
        'chatInput'
      );


    const message =
      String(
        input
          ?input.value
          :''
      )
      .trim();


    /* 빈 입력 */

    if(!message){

      if(input){
        input.focus();
      }

      return;

    }


    /* 최대 길이 */

    if(
      message.length >
      CHAT_MAX_LENGTH
    ){

      appendChatMessage(

        'bot',

        '질문은 ' +
        CHAT_MAX_LENGTH +
        '자 이하로 입력해 주세요.',

        true

      );

      return;

    }


    /* 사용자 메시지 */

    appendChatMessage(

      'user',

      message

    );


    if(input){

      input.value = '';

      input.style.height =
        '44px';

    }


    if(
      typeof dismissMobileKeyboard ===
      'function'
    ){

      dismissMobileKeyboard();

    }


    setChatBusy(
      true
    );


    showChatTyping();


    const controller =
      new AbortController();


    const timeout =
      setTimeout(

        ()=>controller.abort(),

        30000

      );


    try{

      if(isCurrentRouteAssessmentQuestion(message)){
        const answer=currentRouteAssessmentReply(!/[가-힣]/.test(message));
        hideChatTyping();
        appendChatMessage('bot',answer);
        safeWalkAgentRememberTurn(message,answer);
        return;
      }

      /* 날씨는 실제 GPS + Open-Meteo 응답만 사용한다. 실패해도 AI로 넘기지 않는다. */
      if(window.safeWalkWeather?.matches(message)){
        const weather=await window.safeWalkWeather.reply(message,controller.signal);
        hideChatTyping();
        const row=appendChatMessage('bot',weather.text,weather.error);
        if(row){
          row.setAttribute('translate','no');
          const bubble=row.querySelector('.chat-bubble');
          if(bubble&&!weather.error){
            const source=document.createElement('a');
            source.href='https://open-meteo.com/';
            source.target='_blank';
            source.rel='noopener noreferrer';
            source.textContent='open-meteo.com';
            bubble.appendChild(document.createTextNode(' · '));
            bubble.appendChild(source);
          }
        }
        // 위치 좌표와 과거 날씨 수치를 일반 AI 대화 이력에 넣지 않는다.
        safeWalkAgentRememberTurn(message,
          '날씨 질문을 처리했습니다. 날씨 수치는 대화 이력에 저장하지 않습니다. 이후 날씨 질문도 새로 조회해야 하며 추측하면 안 됩니다.');
        return;
      }

      /* ======================================================
         그 밖의 질문을 AI Worker에게 전달
         ====================================================== */

      const data =
        await safeWalkAgentCallWorker(

          message,

          controller.signal

        );


      hideChatTyping();


      const action =
        data.action ||
        {
          type:'none'
        };


      /* ======================================================
         1. AI가 길찾기라고 판단
         ====================================================== */

      if(
        action.type ===
        'route'
      ){

        const routeCommand =
          safeWalkAgentMakeRouteCommand(

            action,

            message

          );


        if(
          !routeCommand
        ){

          const answer =

            data.answer ||

            '길찾기 요청을 정확하게 이해하지 못했습니다. 출발지와 목적지를 조금 더 구체적으로 말씀해 주세요.';


          appendChatMessage(

            'bot',

            answer

          );


          safeWalkAgentRememberTurn(

            message,

            answer

          );


          return;

        }


        /*
          History에는 사용자가 요청한 검색어만 기록한다.
          실제 좌표는 기록하지 않는다.
        */

        const routeMemory =

          routeCommand.originType ===
          'current'

            ?(
                '사용자가 현재 위치에서 "' +
                routeCommand.destinationQuery +
                '"까지 이동하려고 하여 SafeWalk가 실제 장소 후보 확인을 시작했습니다.'
              )

            :(
                '사용자가 "' +
                routeCommand.originQuery +
                '"에서 "' +
                routeCommand.destinationQuery +
                '"까지 이동하려고 하여 SafeWalk가 실제 장소 후보 확인을 시작했습니다.'
              );


        safeWalkAgentRememberTurn(

          message,

          routeMemory

        );


        await beginChatRouteCommand(
          routeCommand
        );


        return;

      }


      /* ======================================================
         2. AI가 현재 위치 주변 시설 검색이라고 판단
         ====================================================== */

      if(
        action.type ===
        'facility'
      ){

        if(
          typeof swBeginFacilityCommand !==
          'function'
        ){

          throw new Error(
            '안전시설 조회 모듈을 사용할 수 없습니다.'
          );

        }


        const command =
          safeWalkAgentMakeFacilityCommand(

            action,

            message

          );


        if(!command){

          throw new Error(
            '안전시설 조회 명령이 올바르지 않습니다.'
          );

        }


        /*
          이전 결과 제거
        */

        safeWalkAgentLastFacilityResults =
          [];


        const facilityOutcome=await swBeginFacilityCommand(command);
        if(facilityOutcome?.status==='cancelled')return;


        /*
          chat-facility.js가 실제 SafeMap 결과를
          화면에 출력한 뒤 그 결과를 History에 기록한다.
        */

        const facilityMemory =
          safeWalkAgentBuildFacilityHistory(facilityOutcome);


        safeWalkAgentRememberTurn(

          message,

          facilityMemory

        );


        return;

      }


      /* ======================================================
         3. 일반 대화
         ====================================================== */

      const answer =
        String(

          data.answer ||

          '답변을 생성하지 못했습니다.'

        )
        .trim();


      appendChatMessage(

        'bot',

        answer

      );


      safeWalkAgentRememberTurn(

        message,

        answer

      );

    }


    catch(error){

      console.error(

        '[SafeWalk Agent] 오류:',

        error

      );


      hideChatTyping();


      const timeoutError =

        error &&
        error.name ===
        'AbortError';


      appendChatMessage(

        'bot',

        timeoutError

          ?'AI 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.'

          :'현재 AI 안내 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',

        true

      );

    }


    finally{

      clearTimeout(
        timeout
      );


      setChatBusy(
        false
      );


      if(
        typeof syncViewportChrome ===
        'function'
      ){

        requestAnimationFrame(
          syncViewportChrome
        );

      }

    }

  };


sendChatMessage._safeWalkAgentV25 =
  true;


console.log(
  '[SafeWalk v2.5] Worker AI Agent Router 활성화'
);
