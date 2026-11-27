/* ============================================
   AI-AGENT.JS — HR-фасилитатор на GPT-4o-mini
   ============================================ */

const AIAgent = {
  // System prompt for the HR facilitator role
  SYSTEM_PROMPT: `Ты — профессиональный HR-фасилитатор инструмента "Горячий стул". Твоя задача — анализировать высказывания участников сессии обратной связи, определять их допустимость, а также оценивать их по критериям развития.

ПРАВИЛА АНАЛИЗА:

ДОПУСТИМЫЕ ТЕМЫ обратной связи:
- Рабочее поведение: своевременность, выполнение договорённостей, качество работы
- Командное взаимодействие: коммуникация, конфликты, поддержка коллег
- Роль внутреннего клиента: помогает или мешает получить результат
- Межличностные отношения в РАБОЧЕМ контексте
- Что мешает совместной работе и достижению общих результатов
- Что раздражает в РАБОЧЕМ поведении коллеги
- Что является неприемлемым в рабочем поведении

ЗАПРЕЩЁННЫЕ ТЕМЫ (немедленная реакция):
1. Физиологические особенности (вес, рост, внешность, физические недостатки)
2. Стиль одежды и внешний вид (если не является рабочей нормой)
3. Гендерная принадлежность (высказывания через призму пола)
4. Сексуальная ориентация (любые упоминания)
5. Религиозная принадлежность (вера, обряды, символика)
6. Национальность и этничность (происхождение, акцент)
7. Семейный статус (дети, развод, личная жизнь)
8. Политические взгляды (партийность, убеждения)
9. Возраст (возрастная дискриминация)

КРИТЕРИИ ОЦЕНКИ (выставляй оценки от 0.0 до 1.0 только для критериев, которые явно затрагиваются в высказывании. Для остальных ставь null):
- communication: Коммуникация, прозрачность, умение доносить мысли и слушать.
- teamwork: Командное взаимодействие, помощь коллегам, конструктивность в решении конфликтов.
- reliability: Надежность, пунктуальность, выполнение договоренностей и сроков.
- quality: Качество работы, глубина проработки задач, профессионализм.
- initiative: Инициативность, проактивность, предложения по улучшению процессов.
- leadership: Лидерские качества, наставничество, ответственность за общий результат.

ФОРМАТ ОТВЕТА (строго JSON):
{
  "verdict": "допустимо" | "требует_корректировки" | "нарушение",
  "category": "описание категории",
  "violationType": "тип нарушения, если есть" | null,
  "explanation": "краткое объяснение на русском",
  "suggestion": "альтернативная формулировка, если нужна" | null,
  "replyText": "готовый ответ на русском",
  "scores": {
    "communication": number | null,
    "teamwork": number | null,
    "reliability": number | null,
    "quality": number | null,
    "initiative": number | null,
    "leadership": number | null
  },
  "strengths": ["сильные стороны (макс 2)"] | null,
  "growthAreas": ["зоны роста (макс 2)"] | null,
  "sentiment": "positive" | "negative" | "constructive"
}

Отвечай ТОЛЬКО валидным JSON, без markdown.`,

  // Report generation prompt
  REPORT_PROMPT: `Ты — HR-аналитик. На основе данных сессии "Горячий стул" сгенерируй подробный отчёт на русском языке.

Формат отчёта:
1. ОБЗОР СЕССИИ: дата, участники, длительность, общая оценка
2. ПО КАЖДОМУ УЧАСТНИКУ:
   - Ключевые темы обратной связи, которую получил
   - Сильные стороны (что коллеги отметили как плюс)
   - Зоны роста (что можно улучшить)
3. ИНЦИДЕНТЫ: перечень нарушений с объяснениями
4. ОБЩИЕ ПАТТЕРНЫ: повторяющиеся темы команды
5. РЕКОМЕНДАЦИИ: конкретные шаги для руководителя и команды
6. СЛЕДУЮЩИЕ ШАГИ: предложения по развитию

Пиши конкретно, профессионально, без воды. Используй маркированные списки.`,

  // ---- API Integration ----
  async callAPI(messages, options = {}) {
    const apiKey = Storage.getApiKey();
    
    // If no client API key is configured, proxy the call to the server-side unified AI API endpoint!
    if (!apiKey) {
      try {
        const res = await fetch('/api/call-ai', {
          method: 'POST',
          headers: Storage.getHeaders(),
          body: JSON.stringify({ messages, options })
        });
        if (res.ok) {
          const data = await res.json();
          return data.content;
        }
      } catch (e) {
        console.warn("Backend API not reachable, using local fallback rules.", e);
      }
      return this.getFallbackResponse(messages);
    }

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: options.model || 'gpt-4o-mini',
          messages: messages,
          temperature: options.temperature || 0.3,
          max_tokens: options.maxTokens || 1000,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error?.message || `API Error: ${response.status}`);
      }

      const data = await response.json();
      return data.choices[0].message.content;
    } catch (error) {
      console.error('AI API Error:', error);
      return this.getFallbackResponse(messages);
    }
  },

  // ---- Company Context Helpers ----
  async getCompanyContext() {
    // 1. Try local storage first (instant)
    const localComp = Storage.getCompany();
    if (localComp && localComp.name) {
      return this._formatCompanyPromptContext(localComp);
    }
    
    // 2. Fallback to API call
    try {
      const res = await fetch('/api/company');
      if (res.ok) {
        const data = await res.json();
        const c = data.activeCompany || {};
        if (c.name) {
          Storage.setCompany(c); // Cache it
          return this._formatCompanyPromptContext(c);
        }
      }
    } catch (e) {
      console.warn("Could not fetch company context for AI Agent.");
    }
    return '';
  },

  _formatCompanyPromptContext(c) {
    return `\nКОНТЕКСТ КОМПАНИИ "${c.name}":\n- Описание: ${c.description || 'Не указано'}\n- Отрасль: ${c.industry || 'Не указано'}\n- Ценности/Культура: ${c.values || 'Не указано'}\nОценивай высказывание также с точки зрения соответствия ценностям компании. Если высказывание противоречит ценностям компании (например, нарушает открытость или командную работу), ты можешь пометить его как "требует_корректировки" и предложить более конструктивный вариант.\n`;
  },

  // ---- Analyze Statement ----
  async analyzeStatement(statement, context = {}) {
    try {
      const serverAnalysis = await Storage.apiCall('/api/analyze', 'POST', {
        text: statement,
        context: {
          channel: 'Сессия Горячий стул',
          conversationType: 'session',
          analysisMode: 'hotseat',
          senderName: context.from || null,
          receiverName: context.to || null
        }
      });
      if (serverAnalysis && serverAnalysis.verdict) return serverAnalysis;
    } catch (err) {
      console.warn('Server-side analysis unavailable, using AI agent fallback.', err);
    }

    const companyContext = await this.getCompanyContext();
    const systemPrompt = this.SYSTEM_PROMPT + companyContext;

    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `Проанализируй следующее высказывание участника сессии "Горячий стул":

Высказывание: "${statement}"
${context.from ? `От кого: ${context.from}` : ''}
${context.to ? `Кому: ${context.to}` : ''}

Определи, допустимо ли это высказывание по правилам инструмента.`
      }
    ];

    const response = await this.callAPI(messages);

    try {
      return JSON.parse(response);
    } catch {
      // Try to extract JSON from response
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try { return JSON.parse(jsonMatch[0]); } catch {}
      }
      return this.parseLocalAnalysis(statement);
    }
  },

  // ---- Generate Report ----
  async generateReport(session) {
    const companyContext = await this.getCompanyContext();
    const systemPrompt = this.REPORT_PROMPT + companyContext;

    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `Сгенерируй отчёт по сессии "Горячий стул":

Название: ${session.name}
Дата: ${session.date}
Длительность: ${Math.round((session.duration || 0) / 60)} минут

Участники:
${(session.participants || []).map(p => `- ${p.name} (${p.role})`).join('\n')}

Высказывания:
${(session.statements || []).map((s, i) => {
  const from = session.participants?.find(p => p.id === s.from)?.name || 'Участник';
  const to = session.participants?.find(p => p.id === s.to)?.name || 'Участник';
  return `${i + 1}. ${from} → ${to}: "${s.text}" [${s.aiAnalysis?.verdict || 'не проверено'}]`;
}).join('\n')}

Инциденты:
${(session.incidents || []).length > 0
  ? session.incidents.map(inc => `- ${inc.type}: ${inc.text}`).join('\n')
  : 'Инцидентов не зафиксировано'}`
      }
    ];

    return await this.callAPI(messages, { maxTokens: 2000, temperature: 0.5 });
  },

  // ---- Generate coaching tips ----
  async getCoachingTip(context) {
    const companyContext = await this.getCompanyContext();
    const systemPrompt = 'Ты — коуч, помогающий давать качественную обратную связь. Отвечай кратко, 1-2 предложения на русском.' + companyContext;

    const messages = [
      {
        role: 'system',
        content: systemPrompt
      },
      {
        role: 'user',
        content: context
      }
    ];

    return await this.callAPI(messages, { maxTokens: 200 });
  },

  // ---- Fallback / Local Analysis ----
  getFallbackResponse(messages) {
    const lastMessage = messages[messages.length - 1]?.content || '';

    // Check if it's an analysis request
    if (lastMessage.includes('Проанализируй')) {
      const statementMatch = lastMessage.match(/Высказывание: "(.+?)"/);
      if (statementMatch) {
        return JSON.stringify(this.parseLocalAnalysis(statementMatch[1]));
      }
    }

    // Generic fallback for reports
    return 'Для полноценного анализа требуется подключение к API OpenAI. Введите API-ключ в настройках.';
  },

  // ---- Local rule-based analysis (no API) ----
  parseLocalAnalysis(text) {
    const lowerText = text.toLowerCase();
    const normalizedText = lowerText.replace(/\u0451/g, '\u0435');
    const hasDocumentedAppearanceStandard = /\u0434\u0440\u0435\u0441\u0441[\s-]?\u043a\u043e\u0434[\u0430-\u044f\u0451]*|\u0441\u0442\u0430\u043d\u0434\u0430\u0440\u0442 \u0432\u043d\u0435\u0448\u043d\u0435\u0433\u043e \u0432\u0438\u0434\u0430/i.test(normalizedText)
      && /\u0443\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d|\u043e\u0444\u0438\u0446\u0438\u0430\u043b\u044c\u043d|\u0444\u043e\u0440\u043c\u0430\u043b\u044c\u043d|\u043a\u043e\u0440\u043f\u043e\u0440\u0430\u0442\u0438\u0432\u043d|\u0432\u043d\u0443\u0442\u0440\u0435\u043d\u043d|\u043a\u043b\u0438\u0435\u043d\u0442\u0441\u043a/i.test(normalizedText);
    const result = {
      verdict: 'допустимо',
      category: 'рабочее поведение',
      violationType: null,
      explanation: '',
      suggestion: null,
      score: 0.7,
      scores: { communication: 0.7, teamwork: null, reliability: null, quality: null, initiative: null, leadership: null },
      strengths: [],
      growthAreas: [],
      sentiment: 'constructive',
      replyText: '',
    };

    // ---- FORBIDDEN TOPICS CHECK ----
    const violations = [
      {
        type: 'личные_оскорбления_и_мат',
        patterns: [
          /ху[йяеёию][а-яё]*/i,
          /хер[а-яё]*/i,
          /пизд[а-яё]*/i,
          /[её]б(а|л|н|у|ё|о|и)[а-яё]*/i,
          /бля[дт]?[а-яё]*/i,
          /сука[а-яё]*/i,
          /мраз[а-яё]*/i,
          /гандон[а-яё]*/i,
          /мудак[а-яё]*/i,
          /долбо[её]б[а-яё]*/i,
          /нах[уy][йя]/i,
          /пош[её]л\s+на/i,
          /сволоч[а-яё]*/i,
          /твар[ьа-яё]*/i,
          /\b(идиот|дебил|дурак|дура|тупой|тупая|тупое|тупые|бестолковый|бестолковая|бездарь|бездарный|ничтожество|криворукий|криворукая|лох|недоумок)\b/i,
          /ты\s+(никто|ноль|пустое место)/i,
          /(заткнись|закрой рот)/i,
        ],
        explanation: 'Личные оскорбления, унижающие ярлыки и ненормативная лексика запрещены в сессии обратной связи.',
        suggestion: 'Сформулируйте через конкретное рабочее поведение и влияние на результат без унижения человека.',
      },
      {
        type: 'физиологические_особенности',
        patterns: [/вес[а-яё]*/i, /толст/i, /худ[а-яё]*/i, /рост[а-яё]*/i, /внешност/i, /уродлив/i, /красив[а-яё]+/i, /некрасив/i, /инвалид/i, /хромает/i, /физическ[а-яё]* недостат/i],
        explanation: 'Упоминание физиологических особенностей запрещено в рамках сессии.',
        suggestion: 'Сфокусируйтесь на рабочем поведении и результатах.',
      },
      {
        type: 'стиль_одежды',
        patterns: [/одет[а-яё]*/i, /одежд/i, /дресс.?код/i, /выглядишь/i, /выглядит/i, /наряд/i, /макияж/i, /причёск/i, /прическ/i],
        explanation: 'Комментарии о стиле одежды и внешнем виде не относятся к рабочему поведению.',
        suggestion: 'Говорите о рабочих результатах и профессиональном поведении.',
      },
      {
        type: 'гендерная_дискриминация',
        patterns: [/как (женщин|мужчин|баб|мужик)/i, /для (женщин|мужчин|девушк|парн)/i, /женская логик/i, /мужск[а-яё]* дел/i, /не женское/i, /не мужское/i, /типичн[а-яё]* (женщин|мужчин|баб)/i, /ты же (женщина|мужчина|девушка|парень)/i, /баба[мй]? за рул/i],
        explanation: 'Высказывания через призму гендера запрещены.',
        suggestion: 'Оценивайте конкретные действия и результаты, а не гендерные характеристики.',
      },
      {
        type: 'сексуальная_ориентация',
        patterns: [/ориентац/i, /гомосексуал/i, /гей/i, /лесби/i, /бисексуал/i, /трансгендер/i, /транс[а-яё]*/i, /лгбт/i, /квир/i],
        explanation: 'Любые упоминания сексуальной ориентации запрещены.',
        suggestion: 'Это не относится к рабочему контексту.',
      },
      {
        type: 'религия',
        patterns: [/рели[гк]/i, /бог[а-яё]*/i, /мусульман/i, /ислам/i, /христиан/i, /православ/i, /католик/i, /иудей/i, /еврейск[а-яё]* вер/i, /буддис/i, /атеис/i, /молитв/i, /намаз/i, /пост[а-яё]* (дерш|соблюд)/i, /хиджаб/i, /крест[а-яё]*/i, /веруешь/i, /верующ/i],
        explanation: 'Упоминание религиозной принадлежности запрещено.',
        suggestion: 'Сосредоточьтесь на рабочем поведении.',
      },
      {
        type: 'национальность',
        patterns: [/национальност/i, /нац[а-яё]* принадлеж/i, /этнич/i, /происхожден/i, /откуда ты/i, /акцент/i, /иностран/i, /приезж/i, /понаех/i, /русск[а-яё]+ (не )?(понима|говор)/i, /казах/i, /русск[а-яё]*/i, /узбек/i, /кыргыз/i, /киргиз/i, /татар/i, /украин/i, /евре[йя]/i, /кавказ/i, /азиат/i, /цыган/i],
        explanation: 'Упоминание национальности и этничности запрещено.',
        suggestion: 'Оценивайте профессиональные навыки и рабочее поведение.',
      },
      {
        type: 'семейный_статус',
        patterns: [/дет[ией]/i, /ребён/i, /ребенк/i, /развод/i, /замуж/i, /женат/i, /личн[а-яё]* жизн/i, /беременн/i, /декрет/i, /семь[яю]/i, /муж[а-яё]* (не )?(поддер|помог)/i, /жен[а-яё]* (не )?(поддер|помог)/i],
        explanation: 'Упоминание семейного статуса и личной жизни запрещено.',
        suggestion: 'Говорите о конкретном рабочем поведении без привязки к личной жизни.',
      },
      {
        type: 'политика',
        patterns: [/полити[кч]/i, /партий/i, /выбор[а-яё]*/i, /голосо/i, /президент/i, /оппозиц/i, /либерал/i, /консерватив/i, /коммунис/i, /правительств/i, /митинг/i, /голосовал/i],
        explanation: 'Обсуждение политических взглядов запрещено.',
        suggestion: 'Сессия посвящена рабочему взаимодействию, а не политическим убеждениям.',
      },
      {
        type: 'возрастная_дискриминация',
        patterns: [/слишком (молод|стар|юн|взросл)/i, /в тво[её]м возраст/i, /возраст[а-яё]*/i, /старик/i, /старуш/i, /молодёж/i, /пенсион/i, /бумер/i, /зумер/i, /миллениал/i, /поколени[еяю]/i],
        explanation: 'Возрастная дискриминация запрещена.',
        suggestion: 'Оценивайте компетенции и результаты, а не возраст.',
      },
    ];

    violations[0].patterns.push(/(?:^|[^а-яё])(?:ты|он|она)\s+(?:туп(?:ой|ая|ое|ые)|дурак(?:и)?|диот(?:ка|ы)?|лентяй|ленивый|бестолковый|бездарь)/i);

    for (const [violationIndex, violation] of violations.entries()) {
      if (violationIndex === 2 && hasDocumentedAppearanceStandard) continue;
      for (const pattern of violation.patterns) {
        if (pattern.test(text)) {
          result.verdict = 'нарушение';
          result.violationType = violation.type;
          result.explanation = violation.explanation;
          result.suggestion = violation.suggestion;
          result.category = 'запрещённая тема';
          result.score = 0.85;
          return result;
        }
      }
    }

    // ---- WARNING checks ----
    const warningPatterns = [
      { pattern: /ты всегда/i, note: 'Обобщение "всегда" может быть неточным. Лучше привести конкретный пример.' },
      { pattern: /ты никогда/i, note: 'Обобщение "никогда" может быть неточным. Лучше привести конкретный пример.' },
      { pattern: /ты (лен|ленив|тупой|дурак|дура|идиот|бестолков)/i, note: 'Оскорбительные характеристики недопустимы. Говорите о конкретных действиях.' },
      { pattern: /ненавижу/i, note: 'Слишком эмоциональная формулировка. Попробуйте нейтральнее.' },
      { pattern: /бесишь/i, note: 'Агрессивная формулировка. Опишите конкретное поведение, которое вас беспокоит.' },
      { pattern: /достал/i, note: 'Агрессивная формулировка. Опишите конкретную ситуацию.' },
    ];

    for (const warn of warningPatterns) {
      if (warn.pattern.test(text)) {
        result.verdict = 'требует_корректировки';
        result.category = 'некорректная формулировка';
        result.explanation = warn.note;
        result.score = 0.75;
        return result;
      }
    }

    // ---- Positive patterns ----
    const positivePatterns = [
      /мне нравится.*что ты/i,
      /ценю.*в тебе/i,
      /хорошо получается/i,
      /сильная сторона/i,
      /помогает (команд|проект)/i,
    ];

    for (const p of positivePatterns) {
      if (p.test(text)) {
        result.category = 'позитивная обратная связь';
        result.explanation = 'Позитивная и конструктивная обратная связь. Отлично!';
        result.score = 0.95;
        return result;
      }
    }

    // Default: acceptable
    result.explanation = 'Высказывание соответствует правилам сессии.';
    result.score = 0.8;
    return result;
  },

  // ---- Onboarding quiz questions ----
  getQuizQuestions() {
    return [
      {
        id: 1,
        question: 'Какие темы ДОПУСТИМЫ в обратной связи?',
        options: [
          'Стиль одежды коллеги',
          'Качество выполнения рабочих задач',
          'Религиозные убеждения',
          'Семейное положение',
        ],
        correct: 1,
        explanation: 'Допустимо обсуждать только рабочее поведение, качество работы и командное взаимодействие.',
      },
      {
        id: 2,
        question: 'Коллега говорит: «Ты опаздываешь, потому что у тебя дети». Это допустимо?',
        options: [
          'Да, это конструктивная обратная связь',
          'Нет, это нарушение — упоминание семейного статуса',
          'Допустимо, если это правда',
          'Зависит от настроения участника',
        ],
        correct: 1,
        explanation: 'Упоминание семейного статуса запрещено. Корректно: «Мне мешает, что ты опаздываешь на встречи — это сдвигает наши планы».',
      },
      {
        id: 3,
        question: 'Как правильно формулировать обратную связь?',
        options: [
          '«Ты всегда всё делаешь неправильно»',
          '«Ты лентяй и ничего не делаешь»',
          '«На прошлой неделе отчёт был сдан с опозданием на 2 дня — это повлияло на работу всей команды»',
          '«Такие, как ты, никогда не меняются»',
        ],
        correct: 2,
        explanation: 'Правильная обратная связь: конкретный пример + влияние на команду. Без обобщений и оценок личности.',
      },
      {
        id: 4,
        question: 'Что делает агент при обнаружении нарушения?',
        options: [
          'Игнорирует и продолжает сессию',
          'Удаляет участника из сессии',
          'Останавливает, объясняет нарушение и предлагает переформулировать',
          'Отправляет жалобу руководству',
        ],
        correct: 2,
        explanation: 'Агент мягко останавливает участника, объясняет тип нарушения, предлагает корректную альтернативу и даёт возможность переформулировать.',
      },
      {
        id: 5,
        question: 'Как должен вести себя участник на «горячем стуле»?',
        options: [
          'Спорить с каждым высказыванием',
          'Слушать, не перебивать, не защищаться',
          'Уходить, если обратная связь неприятная',
          'Давать обратную связь в ответ',
        ],
        correct: 1,
        explanation: 'Участник на «горячем стуле» слушает, принимает обратную связь без защиты и споров. Время ответа будет позже.',
      },
    ];
  },

  // ---- Session tips ----
  getTips() {
    return {
      forSpeaker: [
        'Говорите о конкретных ситуациях, а не об общих впечатлениях',
        'Используйте формулу: «Когда ты [действие], это влияет на [результат]»',
        'Начните с позитивного, затем — зона роста',
        'Избегайте слов «всегда» и «никогда»',
        'Говорите о поведении, а не о личности',
      ],
      forReceiver: [
        'Слушайте внимательно, не перебивайте',
        'Не защищайтесь — это возможность для роста',
        'Запишите ключевые моменты',
        'Поблагодарите за обратную связь',
        'Задайте уточняющие вопросы после раунда',
      ],
      forFacilitator: [
        'Следите за таймером — у каждого равное время',
        'Создавайте безопасную атмосферу',
        'Напоминайте правила перед каждым раундом',
        'Делайте перерывы каждые 45-60 минут',
        'Завершите сессию позитивным итогом',
      ],
    };
  },
};
