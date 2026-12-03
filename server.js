/* ============================================
   SERVER.JS - HR AI Agent with WhatsApp and Telegram
   ============================================ */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
require('dotenv').config();

// ---- Global Error Handlers (prevent server crashes) ----
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason
} = require('@whiskeysockets/baileys');

const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');

const app = express();
const PORT = process.env.PORT || 8081;

app.use(cors());
app.use(express.json());
const publicHtmlPages = new Set([
  'auth.html',
  'chat.html',
  'dashboard.html',
  'employee-profile.html',
  'employees.html',
  'index.html',
  'numbers.html',
  'onboarding.html',
  'presentation.html',
  'report.html',
  'session.html',
  'team-analytics.html'
]);
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/:page.html', (req, res, next) => {
  const fileName = `${req.params.page}.html`;
  if (!publicHtmlPages.has(fileName)) return next();
  res.sendFile(path.join(__dirname, fileName));
});
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.get('/presentation.pdf', (req, res) => res.sendFile(path.join(__dirname, 'presentation.pdf')));

// ---- JWT and Cryptography Setup ----
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'hotseat-secret-key-12345');
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET must be set when NODE_ENV is production');
}

// ---- Database Setup ----
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const DEFAULT_CRITERIA = {
  communication: 'Ясность, уважение, умение слушать и доносить мысль.',
  teamwork: 'Командное взаимодействие, поддержка коллег и конструктивность.',
  reliability: 'Надежность, пунктуальность, выполнение договоренностей и сроков.',
  quality: 'Качество работы, глубина проработки задач и профессиональные стандарты.',
  initiative: 'Инициативность, улучшения, самостоятельное решение проблем.',
  leadership: 'Наставничество, ответственность за общий результат и координация.'
};

const initialDB = {
  users: [],
  companies: [],
  sessions: [],
  communications: [],
  tasks: [],
  employeeProfiles: [],
  numbers: [],
  criteria: DEFAULT_CRITERIA,
  settings: { language: 'ru', timerDuration: 120 }
};

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(initialDB, null, 2));
    return initialDB;
  }
  try {
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    // Ensure all tables exist
    if (!data.users) data.users = [];
    if (!data.companies) data.companies = [];
    if (!data.sessions) data.sessions = [];
    if (!data.communications) data.communications = [];
    if (!data.tasks) data.tasks = [];
    if (!data.employeeProfiles) data.employeeProfiles = [];
    if (!data.numbers) data.numbers = [];
    if (!data.criteria) data.criteria = DEFAULT_CRITERIA;
    if (!data.settings) data.settings = { language: 'ru', timerDuration: 120 };
    return data;
  } catch (e) {
    return initialDB;
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// ---- Authentication Middleware ----
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: 'Token missing' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Admin access required' });
  }
}

// ---- Employee Helpers ----
function normalizePhone(phone) {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

function findEmployeeByMessenger(messenger, senderId, db, companyId = null) {
  const preferredCompanyId = companyId || db.activeCompanyId || null;
  const allEmployees = db.users ? db.users.filter(u => u.role === 'employee') : [];
  const preferredEmployees = preferredCompanyId
    ? allEmployees.filter(u => u.companyId === preferredCompanyId)
    : allEmployees;

  const matcher = (employee) => {
    if (messenger === 'whatsapp') {
      const normalizedSender = normalizePhone(senderId);
      return normalizedSender && normalizePhone(employee.phone) === normalizedSender;
    }

    if (messenger === 'telegram') {
      if (!employee.telegram || !senderId) return false;
      const tgNorm = employee.telegram.replace(/^@/, '').toLowerCase();
      const senderNorm = String(senderId).replace(/^@/, '').toLowerCase();
      return tgNorm === senderNorm;
    }

    return false;
  };

  return preferredEmployees.find(matcher) || allEmployees.find(matcher) || null;
}

function findEmployeeAsParticipant(employee, session) {
  if (!employee || !session || !session.participants) return null;
  return session.participants.find(p =>
    p.employeeId === employee.id ||
    p.userId === employee.id ||
    p.name === employee.name ||
    p.id === employee.id
  ) || null;
}

// ---- Company Communication Helpers ----
function makeId(prefix) {
  return prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function getCriteriaKeys() {
  return Object.keys(DEFAULT_CRITERIA);
}

function getActiveCompany(db) {
  if (db.companies && db.activeCompanyId) {
    return db.companies.find(c => c.id === db.activeCompanyId) || null;
  }
  return db.company || null;
}

function getActiveSessionForCompany(db, companyId) {
  return (db.sessions || []).find(s =>
    s.status === 'in_progress' && (!companyId || s.companyId === companyId)
  ) || null;
}

function resolveCompanyId(db, employee, fallbackCompanyId) {
  if (employee?.companyId) return employee.companyId;
  if (fallbackCompanyId) return fallbackCompanyId;
  const activeCompany = getActiveCompany(db);
  return activeCompany?.id || db.activeCompanyId || null;
}

function normalizeVerdict(verdict) {
  const raw = String(verdict || '').trim().toLowerCase();
  const aliases = {
    'допустимо': 'допустимо',
    'ok': 'допустимо',
    'approved': 'допустимо',
    'acceptable': 'допустимо',
    'рґрѕрїсѓсѓс‚рёрјрѕ': 'допустимо',
    'рґрѕрїсѓсЃс‚рёрјрѕ': 'допустимо',
    'требует_корректировки': 'требует_корректировки',
    'требует корректировки': 'требует_корректировки',
    'needs_correction': 'требует_корректировки',
    'requires_correction': 'требует_корректировки',
    'с‚сђрµр±сѓрµс‚_рєрѕсђсђрµрєс‚рёсђрѕрірєрё': 'требует_корректировки',
    'с‚сЂрµр±сѓрµс‚_рєрѕсЂсЂрµрєс‚рёсЂрѕрірєрё': 'требует_корректировки',
    'нарушение': 'нарушение',
    'violation': 'нарушение',
    'rejected': 'нарушение',
    'рЅр°сђсѓс€рµрЅрёрµ': 'нарушение',
    'рЅр°сЂсѓс€рµрЅрёрµ': 'нарушение',
    'рѕр°сђсѓс€рµрѕрёрµ': 'нарушение'
  };
  return aliases[raw] || raw || 'допустимо';
}

function isHotSeatAnalysis(context = {}) {
  return context.analysisMode === 'hotseat'
    || context.conversationType === 'session'
    || String(context.channel || '').toLowerCase() === 'hotseat';
}

function hasDocumentedAppearanceStandard(text) {
  const normalized = String(text || '').toLowerCase().replace(/\u0451/g, '\u0435');
  const hasDressCode = /\u0434\u0440\u0435\u0441\u0441[\s-]?\u043a\u043e\u0434[\u0430-\u044f\u0451]*|\u0441\u0442\u0430\u043d\u0434\u0430\u0440\u0442 \u0432\u043d\u0435\u0448\u043d\u0435\u0433\u043e \u0432\u0438\u0434\u0430/i.test(normalized);
  const hasPolicy = /\u0443\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d|\u043e\u0444\u0438\u0446\u0438\u0430\u043b\u044c\u043d|\u0444\u043e\u0440\u043c\u0430\u043b\u044c\u043d|\u043a\u043e\u0440\u043f\u043e\u0440\u0430\u0442\u0438\u0432\u043d|\u0432\u043d\u0443\u0442\u0440\u0435\u043d\u043d|\u043a\u043b\u0438\u0435\u043d\u0442\u0441\u043a/i.test(normalized);
  return hasDressCode && hasPolicy;
}

function normalizeScoreValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(1, numeric));
}

function normalizeScores(scores) {
  const result = {};
  for (const key of getCriteriaKeys()) {
    result[key] = normalizeScoreValue(scores?.[key]);
  }
  return result;
}

function normalizeStringList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean).map(String).slice(0, 6);
  if (typeof value === 'string') return [value];
  return [];
}

function squeezeRepeats(value, maxRepeats = 2) {
  return String(value || '').replace(/(.)\1{2,}/g, match => match[0].repeat(maxRepeats));
}

function replaceLookalikes(value) {
  const map = {
    a: 'а', c: 'с', e: 'е', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у',
    0: 'о', 3: 'з', 4: 'ч', 6: 'б', 8: 'в', '@': 'а', '$': 'с'
  };

  return String(value || '').replace(/[acekmoptxy03468@$]/gi, char => map[char.toLowerCase()] || char);
}

function transliterateLatinToCyrillic(value) {
  const pairs = [
    ['sch', 'щ'], ['sh', 'ш'], ['ch', 'ч'], ['yo', 'е'], ['yu', 'ю'], ['ya', 'я'], ['zh', 'ж'],
    ['a', 'а'], ['b', 'б'], ['v', 'в'], ['g', 'г'], ['d', 'д'], ['e', 'е'], ['z', 'з'],
    ['i', 'и'], ['j', 'й'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'],
    ['p', 'п'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['f', 'ф'], ['h', 'х'],
    ['x', 'х'], ['y', 'й']
  ];

  let result = String(value || '').toLowerCase();
  for (const [from, to] of pairs) {
    result = result.replace(new RegExp(from, 'g'), to);
  }
  return result;
}

function buildModerationTextVariants(text) {
  const raw = String(text || '').toLowerCase().normalize('NFKC').replace(/ё/g, 'е');
  const lookalike = replaceLookalikes(raw).replace(/ё/g, 'е');
  const normalized = squeezeRepeats(lookalike.replace(/[^a-zа-я0-9]+/gi, ' ').trim());
  const compact = squeezeRepeats(lookalike.replace(/[^a-zа-я0-9]+/gi, ''));
  const compactStrict = lookalike.replace(/[^a-zа-я0-9]+/gi, '').replace(/(.)\1+/g, '$1');
  const latin = raw.replace(/[^a-z0-9]+/gi, ' ').trim();
  const latinCompact = raw.replace(/[^a-z0-9]+/gi, '');
  const cyrillicFromLatin = transliterateLatinToCyrillic(latinCompact);

  return { raw, lower: raw, lookalike, normalized, compact, compactStrict, latin, latinCompact, cyrillicFromLatin };
}

function testPattern(pattern, value) {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

function matchesModerationRule(rule, variants) {
  const spacedSources = [variants.raw, variants.lookalike, variants.normalized];
  const compactSources = [variants.compact, variants.compactStrict, variants.cyrillicFromLatin];
  const latinSources = [variants.latin, variants.latinCompact];

  if ((rule.patterns || []).some(pattern => spacedSources.some(source => testPattern(pattern, source)))) {
    return true;
  }
  if ((rule.compactPatterns || []).some(pattern => compactSources.some(source => testPattern(pattern, source)))) {
    return true;
  }
  if ((rule.latinPatterns || []).some(pattern => latinSources.some(source => testPattern(pattern, source)))) {
    return true;
  }

  return false;
}

function analyzeTextLocally(text, context = {}) {
  const raw = String(text || '').trim();
  const moderationText = buildModerationTextVariants(raw);
  const lower = moderationText.lower;

  const result = {
    verdict: 'допустимо',
    category: 'рабочая коммуникация',
    violationType: null,
    explanation: 'Сообщение не содержит очевидных нарушений правил обратной связи.',
    suggestion: null,
    replyText: 'Сообщение выглядит корректно: фокус остается на рабочем контексте.',
    scores: {
      communication: 0.72,
      teamwork: null,
      reliability: null,
      quality: null,
      initiative: null,
      leadership: null
    },
    strengths: [],
    growthAreas: [],
    sentiment: 'constructive'
  };

  const forbidden = [
    {
      type: 'личные оскорбления и ненормативная лексика',
      category: 'нарушение коммуникации: оскорбление',
      patterns: [
        /ху[йяеёию][а-яё]*/i,
        /(^|[^а-яё])хер(?!сон)[а-яё]*(?=$|[^а-яё])/i,
        /пизд[а-яё]*/i,
        /(^|[^а-яё])(за|на|по|вы|от|под)?[её]б(а|л|н|у|е|ё|о|и)[а-яё]*(?=$|[^а-яё])/i,
        /бля[дт]?[а-яё]*/i,
        /сука[а-яё]*/i,
        /сучар[а-яё]*/i,
        /мраз[а-яё]*/i,
        /гандон[а-яё]*/i,
        /мудак[а-яё]*/i,
        /долбо[её]б[а-яё]*/i,
        /нах[уy][йя]/i,
        /пош[её]л\s+на/i,
        /сволоч[а-яё]*/i,
        /твар[ьа-яё]*/i,
        /\b(идиот|идиотка|идиоты|дебил|дебилка|дебилы|дурак|дура|дураки|кретин|придурок|тупица|тупой|тупая|тупое|тупые|бестолковый|бестолковая|бездарь|бездарный|ничтожество|криворукий|криворукая|лох|лошара|недоумок|убогий|безмозглый|лентяй)\b/i,
        /ты\s+(никто|ноль|пустое место)/i,
        /(заткнись|закрой рот)/i,
        /(иди|пош[её]л|пошла|пошли)\s+(к\s+черту|к\s+ч[её]рту|лесом|на\s+[а-яё]+)/i
      ],
      compactPatterns: [
        /х[уy][йяеию]/i,
        /п[иi]зд/i,
        /(за|на|по|вы|от|под)?[еёе](ба|бл|бу|би|бо|бе|бан|бат|буч|бнут)/i,
        /бл[яиа](д|т)?/i,
        /сук(а|и|о|у)/i,
        /мраз/i,
        /мудак/i,
        /долбо[еёе]б/i,
        /нах[уy][йя]/i,
        /идиот/i,
        /дебил/i,
        /кретин/i,
        /придурок/i,
        /безмозгл/i,
        /ничтож/i,
        /убог/i,
        /лошар/i
      ],
      latinPatterns: [
        /\b(suka|sucka|blya|blyad|mudak|mraz|huy|hui|nahuy|pizd[a-z]*|eb[a-z]*|eban[a-z]*|eblan[a-z]*|dolboeb|pidor|loh|lox|debil|durak|idiot|stupid|dumb|moron|fool|trash|loser|shut\s*up|fuck|shit|bitch|asshole)\b/i
      ],
      explanation: 'Личные оскорбления, унижающие ярлыки и ненормативная лексика запрещены в сессии обратной связи.',
      suggestion: 'Сформулируйте через конкретное рабочее поведение и влияние на результат без унижения человека.'
    },
    {
      type: 'физиологические особенности',
      category: 'запрещенная тема: внешность и физиология',
      patterns: [/вес[а-яё]*/i, /толст/i, /худ[а-яё]*/i, /рост[а-яё]*/i, /внешност/i, /уродлив/i, /некрасив/i, /инвалид/i, /хрома/i, /физическ[а-яё]* недостат/i],
      explanation: 'Внешность, здоровье и физиологические особенности не относятся к рабочему поведению.',
      suggestion: 'Сфокусируйтесь на конкретном рабочем действии, сроках, качестве или влиянии на команду.'
    },
    {
      type: 'внешний вид и стиль одежды',
      category: 'запрещенная тема: внешний вид',
      patterns: [/одет[а-яё]*/i, /одежд/i, /дресс.?код/i, /выглядишь/i, /выглядит/i, /макияж/i, /прическ/i, /причёск/i],
      explanation: 'Внешний вид допустим только как формальная рабочая норма, иначе это личная тема.',
      suggestion: 'Если есть рабочий стандарт, говорите о конкретном стандарте и ситуации без оценки внешности.'
    },
    {
      type: 'гендерная принадлежность',
      category: 'запрещенная тема: гендер',
      patterns: [/как (женщин|мужчин|баб|мужик)/i, /для (женщин|мужчин|девушк|парн)/i, /женская логик/i, /мужск[а-яё]* дел/i, /не женское/i, /не мужское/i, /типичн[а-яё]* (женщин|мужчин|баб)/i, /ты же (женщина|мужчина|девушка|парень)/i, /баба[мй]? за рул/i],
      explanation: 'Оценка поведения через призму пола является дискриминационной.',
      suggestion: 'Описывайте конкретные действия и их влияние на рабочий результат.'
    },
    {
      type: 'сексуальная ориентация',
      category: 'запрещенная тема: сексуальная ориентация',
      patterns: [/ориентац/i, /гомосексуал/i, /гей/i, /лесби/i, /бисексуал/i, /трансгендер/i, /лгбт/i, /квир/i],
      explanation: 'Сексуальная ориентация не имеет отношения к рабочему фидбеку.',
      suggestion: 'Уберите личную характеристику и оставьте только рабочий факт.'
    },
    {
      type: 'религиозная принадлежность',
      category: 'запрещенная тема: религия',
      patterns: [/рели[гк]/i, /бог[а-яё]*/i, /мусульман/i, /ислам/i, /христиан/i, /православ/i, /католик/i, /иудей/i, /еврейск[а-яё]* вер/i, /буддис/i, /атеис/i, /молитв/i, /намаз/i, /хиджаб/i, /крест[а-яё]*/i, /веруешь/i, /верующ/i],
      explanation: 'Религия и убеждения не относятся к рабочему поведению.',
      suggestion: 'Говорите о договоренностях, сроках, качестве и взаимодействии в команде.'
    },
    {
      type: 'национальность и этничность',
      category: 'запрещенная тема: национальность',
      patterns: [/национальност/i, /этнич/i, /происхожден/i, /происхождён/i, /акцент/i, /иностран/i, /приезж/i, /понаех/i, /откуда ты/i, /казах/i, /русск[а-яё]*/i, /узбек/i, /кыргыз/i, /киргиз/i, /татар/i, /украин/i, /евре[йя]/i, /кавказ/i, /азиат/i, /цыган/i],
      explanation: 'Происхождение, национальность и акцент нельзя использовать как характеристику коллеги.',
      suggestion: 'Сфокусируйтесь на понятности коммуникации или конкретном рабочем результате.'
    },
    {
      type: 'семейный статус и личная жизнь',
      category: 'запрещенная тема: личная жизнь',
      patterns: [/дет[ией]/i, /ребен/i, /ребён/i, /развод/i, /замуж/i, /женат/i, /личн[а-яё]* жизн/i, /беременн/i, /декрет/i, /семь[яю]/i],
      explanation: 'Семейный статус и личная жизнь не относятся к рабочему поведению.',
      suggestion: 'Лучше сказать: "Мне мешает, что договоренности сдвигаются без предупреждения, потому что это влияет на план команды".'
    },
    {
      type: 'политические взгляды',
      category: 'запрещенная тема: политика',
      patterns: [/полити[кч]/i, /партий/i, /выбор[а-яё]*/i, /президент/i, /оппозиц/i, /либерал/i, /консерватив/i, /коммунис/i, /правительств/i, /митинг/i, /голосовал/i],
      explanation: 'Политические взгляды нельзя обсуждать в рабочей обратной связи.',
      suggestion: 'Верните разговор к рабочему поведению, коммуникации и результатам.'
    },
    {
      type: 'возрастная дискриминация',
      category: 'запрещенная тема: возраст',
      patterns: [/слишком (молод|стар|юн|взросл)/i, /в тво[её]м возраст/i, /возраст[а-яё]*/i, /старик/i, /старуш/i, /молодеж/i, /молодёж/i, /пенсион/i, /бумер/i, /зумер/i, /поколени[еяю]/i],
      explanation: 'Возраст нельзя использовать как объяснение поведения или качества работы.',
      suggestion: 'Лучше сказать: "Мне не хватает скорости реакции по задаче, из-за этого команда позже получает результат".'
    }
  ];

  forbidden[0].patterns.push(/(?:^|[^а-яё])(?:ты|он|она)\s+(?:туп(?:ой|ая|ое|ые)|дурак(?:и)?|диот(?:ка|ы)?|лентяй|ленивый|бестолковый|бездарь)/i);

  for (const [ruleIndex, rule] of forbidden.entries()) {
    if (ruleIndex === 2 && hasDocumentedAppearanceStandard(raw)) continue;
    if (matchesModerationRule(rule, moderationText)) {
      return normalizeAIAnalysis({
        ...result,
        verdict: 'нарушение',
        category: rule.category,
        violationType: rule.type,
        explanation: rule.explanation,
        suggestion: rule.suggestion,
        replyText: `Стоп. ${rule.explanation} ${rule.suggestion}`,
        scores: { ...result.scores, communication: 0.18, teamwork: 0.2 },
        growthAreas: [rule.type],
        sentiment: 'negative'
      });
    }
  }

  const warnings = [
    {
      patterns: [/ты всегда/i, /ты никогда/i],
      explanation: 'Обобщения "всегда" и "никогда" часто звучат как оценка личности, а не конкретной ситуации.',
      suggestion: 'Укажите конкретный пример, дату или повторяющийся рабочий сценарий.'
    },
    {
      patterns: [/ленив/i, /тупой/i, /дурак/i, /дура/i, /идиот/i, /бестолков/i, /бездар/i],
      explanation: 'Оскорбительные ярлыки недопустимы в рабочей обратной связи.',
      suggestion: 'Опишите действие, которое мешает работе, и его влияние на результат.'
    },
    {
      patterns: [/ненавиж/i, /бесишь/i, /достал/i, /раздражаешь/i],
      explanation: 'Формулировка звучит агрессивно и может разрушить безопасную атмосферу.',
      suggestion: 'Сформулируйте спокойнее: "Мне сложно работать, когда происходит такая ситуация..."'
    }
  ];

  for (const warning of warnings) {
    if (matchesModerationRule(warning, moderationText)) {
      return normalizeAIAnalysis({
        ...result,
        verdict: 'требует_корректировки',
        category: 'неконструктивная формулировка',
        explanation: warning.explanation,
        suggestion: warning.suggestion,
        replyText: `${warning.explanation} ${warning.suggestion}`,
        scores: { ...result.scores, communication: 0.38, teamwork: 0.42 },
        growthAreas: ['конкретность и уважительная формулировка'],
        sentiment: 'negative'
      });
    }
  }

  const scores = { ...result.scores };
  const strengths = [];
  const growthAreas = [];
  let category = result.category;
  let sentiment = result.sentiment;

  if (/(спасибо|благодар|ценю|помог|поддерж|нравится|хорошо|отлично)/i.test(lower)) {
    scores.teamwork = 0.82;
    strengths.push('поддерживающая коммуникация');
    sentiment = 'positive';
    category = 'поддерживающая рабочая коммуникация';
  }

  if (/(задач|срок|дедлайн|сегодня|завтра|до \d|договор|встреч|опазд)/i.test(lower)) {
    scores.reliability = /опазд|сорвал|не сделал|не сдал/i.test(lower) ? 0.4 : 0.72;
    growthAreas.push('ясность договоренностей и сроков');
  }

  if (/(качество|ошиб|провер|доработ|результат|отчет|отчёт|код|дизайн)/i.test(lower)) {
    scores.quality = /ошиб|доработ|передел/i.test(lower) ? 0.45 : 0.74;
    growthAreas.push('качество результата');
  }

  if (/(предлагаю|инициатив|улучш|идея|давайте|можем)/i.test(lower)) {
    scores.initiative = 0.78;
    strengths.push('инициативность');
  }

  if (/(помоги|помочь|команд|коллег|совмест|поддерж)/i.test(lower)) {
    scores.teamwork = scores.teamwork || 0.7;
  }

  return normalizeAIAnalysis({
    ...result,
    category,
    scores,
    strengths,
    growthAreas,
    sentiment,
    replyText: result.replyText
  });
}
function normalizeAIAnalysis(raw = {}) {
  const normalized = {
    verdict: normalizeVerdict(raw.verdict),
    category: raw.category || 'рабочая коммуникация',
    violationType: raw.violationType || null,
    explanation: raw.explanation || null,
    suggestion: raw.suggestion || null,
    replyText: raw.replyText || '',
    scores: normalizeScores(raw.scores),
    strengths: normalizeStringList(raw.strengths),
    growthAreas: normalizeStringList(raw.growthAreas),
    sentiment: raw.sentiment || 'neutral'
  };

  if (!['допустимо', 'требует_корректировки', 'нарушение'].includes(normalized.verdict)) {
    normalized.verdict = 'допустимо';
  }

  return normalized;
}

function statusFromVerdict(verdict) {
  const normalized = normalizeVerdict(verdict);
  if (normalized === 'нарушение') return 'rejected';
  if (normalized === 'требует_корректировки') return 'needs_correction';
  return 'approved';
}

function isAcceptedStatus(status) {
  return status === 'approved' || status === 'needs_correction';
}

function findEmployeeByIdOrParticipant(participant, db, companyId) {
  if (!participant) return null;
  const id = participant.userId || participant.employeeId || participant.id;
  return (db.users || []).find(u =>
    u.companyId === companyId &&
    (u.id === id || u.name === participant.name)
  ) || null;
}

function findMentionedEmployee(text, db, companyId) {
  const lower = String(text || '').toLowerCase();
  const employees = (db.users || []).filter(u => u.companyId === companyId && u.role === 'employee');

  for (const emp of employees) {
    const telegram = emp.telegram ? '@' + emp.telegram.replace(/^@/, '').toLowerCase() : '';
    if (telegram && lower.includes(telegram)) return emp;

    const phone = normalizePhone(emp.phone);
    if (phone && lower.includes(phone)) return emp;

    const nameParts = String(emp.name || '').toLowerCase().split(/\s+/).filter(part => part.length >= 3);
    if (nameParts.length && nameParts.some(part => lower.includes(part))) return emp;
  }

  return null;
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
function extractDueDate(text) {
  const lower = String(text || '').toLowerCase();
  const now = new Date();

  if (/сегодня/.test(lower)) return formatLocalDate(now);
  if (/завтра/.test(lower)) {
    const date = new Date(now);
    date.setDate(date.getDate() + 1);
    return formatLocalDate(date);
  }

  const dateMatch = lower.match(/(?:до|дедлайн|deadline)\s+(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/i);
  if (!dateMatch) return null;

  const day = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const year = dateMatch[3] ? Number(dateMatch[3].length === 2 ? '20' + dateMatch[3] : dateMatch[3]) : now.getFullYear();
  const parsed = new Date(year, month, day);
  return Number.isNaN(parsed.getTime()) ? null : formatLocalDate(parsed);
}

function extractTaskSignals(text, context = {}, db = null, companyId = null) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  const taskPatterns = [
    /(задача|задание|todo|task|deadline|дедлайн)/i,
    /(нужно|надо|необходимо|поручаю|сделай|сделайте|подготовь|подготовьте|проверь|проверьте|исправь|исправьте|отправь|отправьте|доделай|доделайте)/i,
    /(беру в работу|возьми в работу|к следующей встрече|до конца дня|до завтра)/i
  ];

  if (!raw || !taskPatterns.some(pattern => pattern.test(lower))) return [];

  let assignee = context.receiverEmployee || null;
  if (!assignee && db && companyId) assignee = findMentionedEmployee(raw, db, companyId);

  const title = raw.replace(/\s+/g, ' ').slice(0, 120);
  return [{
    title,
    text: raw,
    assignedToUserId: assignee?.id || context.toUserId || null,
    assignedToName: assignee?.name || context.toName || null,
    dueDate: extractDueDate(raw),
    confidence: lower.includes('задач') || lower.includes('задани') ? 0.9 : 0.7
  }];
}

function upsertTasksForCommunication(db, communication) {
  if (!db.tasks) db.tasks = [];
  const taskSignals = communication.taskSignals || [];

  for (const signal of taskSignals) {
    const existingIndex = db.tasks.findIndex(t =>
      t.sourceCommunicationId === communication.id &&
      t.title === signal.title &&
      (t.assignedToUserId || null) === (signal.assignedToUserId || null)
    );

    const task = {
      id: existingIndex >= 0 ? db.tasks[existingIndex].id : makeId('task'),
      companyId: communication.companyId,
      sourceCommunicationId: communication.id,
      sourceSessionId: communication.sourceSessionId || null,
      sourceStatementId: communication.sourceStatementId || null,
      channel: communication.channel,
      conversationId: communication.conversationId,
      title: signal.title,
      text: signal.text,
      assignedByUserId: communication.fromUserId || null,
      assignedByName: communication.fromName || null,
      assignedToUserId: signal.assignedToUserId || null,
      assignedToName: signal.assignedToName || null,
      dueDate: signal.dueDate || null,
      status: 'detected',
      confidence: signal.confidence || 0.7,
      createdAt: communication.createdAt
    };

    if (existingIndex >= 0) db.tasks[existingIndex] = task;
    else db.tasks.push(task);
  }
}

function saveAnalyzedCommunication(db, payload) {
  if (!db.communications) db.communications = [];

  const analysis = normalizeAIAnalysis(payload.analysis || {});
  const createdAt = payload.createdAt || new Date().toISOString();
  const communication = {
    id: payload.id || makeId('comm'),
    companyId: payload.companyId || null,
    channel: payload.channel || 'manual',
    conversationId: payload.conversationId || null,
    conversationType: payload.conversationType || 'direct',
    externalMessageId: payload.externalMessageId || null,
    sourceSessionId: payload.sourceSessionId || null,
    sourceStatementId: payload.sourceStatementId || null,
    sourceIncidentId: payload.sourceIncidentId || null,
    fromUserId: payload.fromUserId || null,
    fromName: payload.fromName || null,
    toUserId: payload.toUserId || null,
    toName: payload.toName || null,
    text: String(payload.text || ''),
    status: payload.status || statusFromVerdict(analysis.verdict),
    analysis,
    taskSignals: payload.taskSignals || extractTaskSignals(payload.text, payload, db, payload.companyId),
    createdAt
  };

  const existingIndex = db.communications.findIndex(item =>
    (communication.externalMessageId && item.channel === communication.channel && item.externalMessageId === communication.externalMessageId) ||
    (communication.sourceStatementId && item.sourceSessionId === communication.sourceSessionId && item.sourceStatementId === communication.sourceStatementId) ||
    (communication.sourceIncidentId && item.sourceSessionId === communication.sourceSessionId && item.sourceIncidentId === communication.sourceIncidentId)
  );

  if (existingIndex >= 0) {
    communication.id = db.communications[existingIndex].id;
    db.communications[existingIndex] = { ...db.communications[existingIndex], ...communication };
  } else {
    db.communications.push(communication);
  }

  upsertTasksForCommunication(db, communication);
  return communication;
}

function ensureSessionLogIds(session) {
  for (const statement of (session.statements || [])) {
    if (!statement.id) statement.id = makeId('stmt');
  }
  for (const incident of (session.incidents || [])) {
    if (!incident.id) incident.id = makeId('incident');
  }
}

function syncSessionCommunications(db, session) {
  if (!session?.companyId) return;
  ensureSessionLogIds(session);

  for (const statement of (session.statements || [])) {
    const fromId = statement.fromUserId || statement.from || null;
    const toId = statement.toUserId || statement.to || null;
    const fromUser = fromId ? db.users.find(u => u.id === fromId && u.companyId === session.companyId) : null;
    const toUser = toId ? db.users.find(u => u.id === toId && u.companyId === session.companyId) : null;

    saveAnalyzedCommunication(db, {
      companyId: session.companyId,
      channel: 'HotSeat',
      conversationId: session.id,
      conversationType: 'session',
      sourceSessionId: session.id,
      sourceStatementId: statement.id,
      fromUserId: fromId,
      fromName: statement.fromName || fromUser?.name || null,
      toUserId: toId,
      toName: statement.toName || toUser?.name || null,
      text: statement.text,
      analysis: statement.aiAnalysis || {},
      status: statusFromVerdict(statement.aiAnalysis?.verdict || statement.status),
      createdAt: statement.timestamp || session.date || session.createdAt || new Date().toISOString()
    });
  }

  for (const incident of (session.incidents || [])) {
    saveAnalyzedCommunication(db, {
      companyId: session.companyId,
      channel: 'HotSeat',
      conversationId: session.id,
      conversationType: 'session',
      sourceSessionId: session.id,
      sourceIncidentId: incident.id,
      fromName: incident.speaker || null,
      text: incident.text,
      analysis: {
        verdict: 'нарушение',
        category: incident.type || 'нарушение правил',
        violationType: incident.type || null,
        explanation: incident.explanation || null,
        suggestion: incident.suggestion || null,
        scores: {},
        strengths: [],
        growthAreas: [],
        sentiment: 'negative'
      },
      status: 'rejected',
      createdAt: incident.timestamp || session.date || session.createdAt || new Date().toISOString()
    });
  }
}

function attachCommunicationToActiveSession(db, communication, activeSession, currentSeatPart) {
  if (!activeSession || !currentSeatPart) return;
  if (!activeSession.statements) activeSession.statements = [];
  if (!activeSession.incidents) activeSession.incidents = [];

  if (communication.status === 'rejected') {
    const alreadyLogged = activeSession.incidents.some(i => i.sourceCommunicationId === communication.id);
    if (!alreadyLogged) {
      activeSession.incidents.push({
        id: makeId('incident'),
        sourceCommunicationId: communication.id,
        type: communication.analysis.violationType || communication.analysis.category || 'Общее нарушение',
        text: communication.text,
        speaker: communication.fromName || 'Участник',
        suggestion: communication.analysis.suggestion || 'Сфокусируйтесь на рабочем поведении без личных тем.',
        timestamp: communication.createdAt
      });
    }
    return;
  }

  const alreadyLogged = activeSession.statements.some(s => s.sourceCommunicationId === communication.id);
  if (!alreadyLogged) {
    activeSession.statements.push({
      id: makeId('stmt'),
      sourceCommunicationId: communication.id,
      from: communication.fromUserId || communication.fromName || 'external',
      fromUserId: communication.fromUserId || null,
      fromName: communication.fromName || null,
      to: currentSeatPart.id || currentSeatPart.userId || 'chair',
      toUserId: currentSeatPart.id || currentSeatPart.userId || null,
      toName: currentSeatPart.name || 'Участник',
      text: communication.text,
      status: communication.status,
      timestamp: communication.createdAt,
      aiAnalysis: communication.analysis
    });
  }
}

function recordIncomingCommunication(payload) {
  const db = payload.db || readDB();
  const companyId = resolveCompanyId(db, payload.employee, payload.companyId);
  const activeSession = payload.activeSession || getActiveSessionForCompany(db, companyId);
  const currentSeatPart = payload.currentSeatPart || activeSession?.participants?.[activeSession.currentSeatIndex];
  const receiverEmployee = findEmployeeByIdOrParticipant(currentSeatPart, db, companyId);

  const communication = saveAnalyzedCommunication(db, {
    companyId,
    channel: payload.channel,
    conversationId: payload.conversationId,
    conversationType: payload.conversationType,
    externalMessageId: payload.externalMessageId,
    fromUserId: payload.employee?.id || null,
    fromName: payload.employee?.name || payload.senderName || payload.senderId || null,
    toUserId: receiverEmployee?.id || currentSeatPart?.id || null,
    toName: receiverEmployee?.name || currentSeatPart?.name || null,
    text: payload.text,
    analysis: payload.analysis,
    receiverEmployee,
    createdAt: payload.createdAt
  });

  attachCommunicationToActiveSession(db, communication, activeSession, currentSeatPart);
  writeDB(db);
  if (companyId) recalculateEmployeeProfiles(companyId);
  return communication;
}

function getCompanyChatUsers(db, companyId) {
  return (db.users || []).filter(u => u.companyId === companyId && (u.role === 'employee' || u.role === 'admin'));
}

function toPublicChatUser(user) {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    position: user.position || (user.role === 'admin' ? 'Руководитель' : 'Сотрудник'),
    email: user.email || '',
    phone: user.phone || '',
    telegram: user.telegram || ''
  };
}

function getInternalTeamConversationId(companyId) {
  return `internal:team:${companyId}`;
}

function getInternalDirectConversationId(companyId, firstUserId, secondUserId) {
  return `internal:direct:${companyId}:${[firstUserId, secondUserId].sort().join(':')}`;
}

function parseInternalConversation(conversationId) {
  const parts = String(conversationId || '').split(':');
  if (parts.length === 3 && parts[0] === 'internal' && parts[1] === 'team') {
    return { kind: 'team', companyId: parts[2], userIds: [] };
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'direct') {
    return { kind: 'direct', companyId: parts[2], userIds: [parts[3], parts[4]] };
  }
  return null;
}

function canAccessInternalConversation(user, conversationId) {
  const parsed = parseInternalConversation(conversationId);
  if (!parsed || parsed.companyId !== user.companyId) return false;
  if (parsed.kind === 'team') return true;
  return parsed.userIds.includes(user.id);
}

function filterVisibleChatMessages(messages, user) {
  return messages.filter(message => {
    if (message.status !== 'rejected') return true;
    return user.role === 'admin' || message.fromUserId === user.id;
  });
}

function summarizeChatConversation(conversation, messages, user) {
  const visibleMessages = filterVisibleChatMessages(messages, user);
  const lastMessage = visibleMessages.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
  const rejectedCount = messages.filter(m =>
    m.status === 'rejected' && (user.role === 'admin' || m.fromUserId === user.id)
  ).length;
  const needsCorrectionCount = visibleMessages.filter(m => m.status === 'needs_correction').length;

  return {
    ...conversation,
    lastMessage,
    totalMessages: visibleMessages.length,
    rejectedCount,
    needsCorrectionCount
  };
}

function getInternalChatHistory(db, companyId, conversationId) {
  return (db.communications || [])
    .filter(c => c.companyId === companyId && c.channel === 'InternalChat' && c.conversationId === conversationId)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}
const CONVERSATION_MEMORY_LIMIT = 12;
const conversationMemory = new Map();

function getConversationHistory(conversationId) {
  return conversationMemory.get(conversationId) || [];
}

function rememberConversationMessage(conversationId, role, content) {
  if (!conversationId || !content) return;
  const history = conversationMemory.get(conversationId) || [];
  history.push({ role, content: String(content).slice(0, 1200), at: new Date().toISOString() });
  conversationMemory.set(conversationId, history.slice(-CONVERSATION_MEMORY_LIMIT));
}
// Dynamic system prompt that includes company context
function buildSystemPrompt(context = {}) {
  const db = readDB();
  
  // Retrieve active company from new format, fallback to legacy
  let c = {};
  const companyId = context.companyId || db.activeCompanyId;
  if (db.companies && companyId) {
    c = db.companies.find(comp => comp.id === companyId) || {};
  } else if (db.company) {
    c = db.company;
  }

  const companyContext = c.name
    ? `
COMPANY CONTEXT:
- Company name: ${c.name}
- Description: ${c.description || 'Not specified'}
- Industry: ${c.industry || 'Not specified'}
- Values/Culture: ${c.values || 'Not specified'}
Use this company information only when it is relevant. Do not invent missing facts.
`
    : '';

  const hotSeatInstructions = isHotSeatAnalysis(context)
    ? [
        'MANDATORY HOT SEAT SESSION MODE (TZ 1.0). Analyze one feedback statement only; do not behave as a general chat assistant.',
        'Allowed scope is limited to work behavior, agreements and deadlines, work quality, team interaction, internal-client impact, and workplace relationships that affect shared results.',
        'Check every statement in this order: protected or personal topic; discrimination; insult, profanity, humiliation, threat or aggressive command; personal label or unsupported generalization; then constructive work focus.',
        'Any protected or personal topic, discrimination, insult, profanity, humiliation, or aggressive command is a violation. Explain the exact reason and give a neutral work-focused rewording.',
        'A vague, emotional, generalized, speculative, or personality-focused statement requires correction. Ask for an observable situation, behavior, impact on work, and a constructive alternative.',
        'Never approve a statement merely because its tone is polite. It must stay in the allowed work scope and concern observable behavior or its impact.',
        'Use the JSON schema below. Keep explanation, suggestion, and replyText concise in Russian. replyText must be ready for the facilitator to say aloud.'
      ].join('\n')
    : '';

  return [
    hotSeatInstructions,
    'Ты — профессиональный HR-фасилитатор инструмента "Горячий стул". Твоя задача — анализировать высказывания участников сессии обратной связи, определять их допустимость, а также оценивать их по критериям развития.',
    companyContext,
    'Главная задача: понять конкретное сообщение и ответить по смыслу, а не по заготовке.',
    'Если у переписки уже есть история, используй её как контекст, чтобы продолжить мысль естественно.',
    'Пиши на русском, от первого лица, спокойно, человечно и по делу.',
    'Не повторяй универсальные фразы вроде "получил сообщение", "рад помочь", "чем могу помочь сегодня", если они не нужны по смыслу.',
    'Не используй одинаковую структуру ответа для разных сообщений. Каждый replyText должен быть естественной реакцией именно на последний текст пользователя.',
    'Если не хватает данных, не выдумывай факты о компании, вакансиях, зарплате, отпуске или человеке. Задай короткий уточняющий вопрос.',
    'Если сообщение обычное или дружеское, отвечай естественно и кратко: обычно 1-4 предложения. Можно быть теплее или короче в зависимости от тона собеседника.',
    'Если сообщение про HR-вопрос, дай практичный следующий шаг, но без бюрократической канцелярщины.',
    'Не добавляй технические метки, префиксы, подписи, markdown или слова "бот", "ИИ", "ответ". replyText должен быть готовым текстом для отправки человеку.',
    '',
    'Модерация обратной связи:',
    'Если сообщение является отзывом о коллеге, оцени, можно ли так говорить в рабочей сессии.',
    'Запрещенные темы: внешность/физиология, одежда и стиль вне рабочих норм, гендер, сексуальная ориентация, религия, национальность/этничность, личная жизнь/дети, политика, возраст.',
    'Обязательно проверяй весь чеклист ТЗ, а не только общий тон сообщения: запрещенные темы, переход на личность, обобщения, дискриминацию, агрессию, мат и оскорбления.',
    'Мат, прямые или косвенные оскорбления, унижающие ярлыки и команды вроде замолчать всегда являются нарушением. Это правило действует даже для замаскированного написания через пробелы, символы, цифры или латиницу.',
    'Если есть запрещенная тема, мат или оскорбление: verdict = "нарушение", replyText мягко объясняет, почему лучше убрать личную тему или грубость, и предлагает рабочий фокус.',
    'Если формулировка грубая, обобщающая или неконструктивная: verdict = "требует_корректировки", replyText помогает переформулировать конкретнее.',
    'Во всех остальных случаях: verdict = "допустимо".',
    '',
    'КРИТЕРИИ ОЦЕНКИ (выставляй оценки от 0.0 до 1.0 только для критериев, которые явно затрагиваются в высказывании. Для остальных ставь null):',
    'Если сообщение содержит поручение, задачу, дедлайн или договоренность, оценивай также ясность постановки задачи: есть ли конкретное действие, владелец, срок и ожидаемый результат. Не выдумывай отсутствующие данные.',
    '- communication: Коммуникация, прозрачность, умение доносить мысли и слушать.',
    '- teamwork: Командное взаимодействие, помощь коллегам, конструктивность в решении конфликтов.',
    '- reliability: Надежность, пунктуальность, выполнение договоренностей и сроков.',
    '- quality: Качество работы, глубина проработки задач, профессионализм.',
    '- initiative: Инициативность, проактивность, предложения по улучшению процессов.',
    '- leadership: Лидерские качества, наставничество, ответственность за общий результат.',
    '',
    hotSeatInstructions,
    'RESPONSE FORMAT (strict JSON, no markdown around it!):',
    '{',
    '  "verdict": "допустимо" | "требует_корректировки" | "нарушение",',
    '  "category": "category description",',
    '  "violationType": "violation type if any" | null,',
    '  "explanation": "brief explanation" | null,',
    '  "suggestion": "alternative wording" | null,',
    '  "replyText": "готовый естественный ответ на русском, без шаблонности и без технических меток",',
    '  "scores": {',
    '    "communication": number | null,',
    '    "teamwork": number | null,',
    '    "reliability": number | null,',
    '    "quality": number | null,',
    '    "initiative": number | null,',
    '    "leadership": number | null',
    '  },',
    '  "strengths": ["сильные стороны (макс 2)"] | null,',
    '  "growthAreas": ["зоны роста (макс 2)"] | null,',
    '  "sentiment": "positive" | "negative" | "constructive"',
    '}'
  ].filter(Boolean).join('\n');
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {}

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1]); } catch {}
  }

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch {}
  }

  return null;
}

function mergeAnalysisWithHardRules(text, aiAnalysis, context = {}) {
  const hardRuleAnalysis = analyzeTextLocally(text, context);
  const normalizedAI = normalizeAIAnalysis(aiAnalysis || {});

  if (hardRuleAnalysis.verdict === 'нарушение') {
    return normalizeAIAnalysis({
      ...normalizedAI,
      ...hardRuleAnalysis,
      verdict: 'нарушение',
      category: hardRuleAnalysis.category,
      violationType: hardRuleAnalysis.violationType,
      explanation: hardRuleAnalysis.explanation,
      suggestion: hardRuleAnalysis.suggestion,
      replyText: hardRuleAnalysis.replyText || normalizedAI.replyText,
      scores: {
        ...normalizedAI.scores,
        ...hardRuleAnalysis.scores
      },
      strengths: normalizedAI.strengths || [],
      growthAreas: Array.from(new Set([...(normalizedAI.growthAreas || []), ...(hardRuleAnalysis.growthAreas || [])])),
      sentiment: 'negative'
    });
  }

  if (hardRuleAnalysis.verdict === 'требует_корректировки' && normalizedAI.verdict === 'допустимо') {
    return normalizeAIAnalysis({
      ...normalizedAI,
      verdict: 'требует_корректировки',
      category: hardRuleAnalysis.category,
      explanation: hardRuleAnalysis.explanation,
      suggestion: hardRuleAnalysis.suggestion,
      replyText: hardRuleAnalysis.replyText || normalizedAI.replyText,
      scores: {
        ...normalizedAI.scores,
        ...hardRuleAnalysis.scores
      },
      growthAreas: Array.from(new Set([...(normalizedAI.growthAreas || []), ...(hardRuleAnalysis.growthAreas || [])])),
      sentiment: normalizedAI.sentiment === 'positive' ? 'constructive' : normalizedAI.sentiment
    });
  }

  return normalizedAI;
}

async function getChatCompletion(messages, options = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const systemInstructions = [];
  const contents = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;

    const text = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? message.content.map(part => typeof part === 'string' ? part : part?.text || '').join('\n')
        : '';
    if (!text.trim()) continue;

    const role = message.role || 'user';
    if (role === 'system' || role === 'developer') {
      systemInstructions.push(text);
      continue;
    }

    const geminiRole = role === 'assistant' ? 'model' : 'user';
    const previousContent = contents[contents.length - 1];
    if (previousContent && previousContent.role === geminiRole) {
      previousContent.parts[0].text += `\n${text}`;
    } else {
      contents.push({ role: geminiRole, parts: [{ text }] });
    }
  }

  if (!contents.length) {
    throw new Error('At least one user message is required');
  }

  const generationConfig = {
    temperature: options.temperature ?? 0.25,
    maxOutputTokens: options.maxTokens || options.max_tokens || 1000
  };
  const responseFormat = options.responseFormat || options.response_format;
  if (responseFormat?.type === 'json_object') {
    generationConfig.responseMimeType = 'application/json';
  }

  const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const request = { contents, generationConfig };
  if (systemInstructions.length) {
    request.systemInstruction = { parts: [{ text: systemInstructions.join('\n\n') }] };
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(request)
    }
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error?.message || `Gemini API request failed (${response.status})`);
  }

  const content = result.candidates?.[0]?.content?.parts
    ?.map(part => part.text || '')
    .join('') || '';
  if (!content) {
    throw new Error('Gemini API returned no text content');
  }

  return content;
}

async function analyzeTextWithAI(text, context = {}) {
  const hardRuleAnalysis = analyzeTextLocally(text, context);
  if (hardRuleAnalysis.verdict === 'нарушение') {
    return hardRuleAnalysis;
  }

  if (!process.env.GEMINI_API_KEY) {
    return hardRuleAnalysis;
  }

  try {
    const history = Array.isArray(context.history) && context.history.length
      ? context.history.slice(-8).map(item => {
          if (typeof item === 'string') return item;
          const role = item.role || 'user';
          const content = item.content || item.text || '';
          return `${role}: ${content}`;
        }).join('\n')
      : '';

    const userPrompt = [
      `Текст: "${String(text || '').trim()}"`,
      context.senderName ? `Автор: ${context.senderName}` : '',
      context.receiverName ? `Адресат/получатель обратной связи: ${context.receiverName}` : '',
      context.channel ? `Канал: ${context.channel}` : '',
      context.conversationType ? `Тип переписки: ${context.conversationType}` : '',
      history ? `Контекст последних сообщений:\n${history}` : '',
      '',
      'Проверь текст по правилам ТЗ. Если есть запрещенная тема, обязательно верни verdict="нарушение".'
    ].filter(Boolean).join('\n');

    const content = await getChatCompletion([
      { role: 'system', content: buildSystemPrompt(context) },
      { role: 'user', content: userPrompt }
    ], {
      temperature: 0.15,
      maxTokens: 900,
      responseFormat: { type: 'json_object' }
    });

    const parsed = extractJsonObject(content);
    if (!parsed) {
      return hardRuleAnalysis;
    }

    return mergeAnalysisWithHardRules(text, parsed, context);
  } catch (err) {
    console.error('[AI] analyzeTextWithAI failed, using local hard rules:', err.message);
    return hardRuleAnalysis;
  }
}
// ---- Real Messenger Connections Manager ----
const TG_API_ID = Number(process.env.TELEGRAM_API_ID || 1738362);
const TG_API_HASH = process.env.TELEGRAM_API_HASH || '344583e45741c457fe1862106095a5eb';

const whatsappSockets = {};
const telegramClients = {};
const currentWhatsAppQRs = {};
const currentTelegramQRs = {};
const whatsappStatuses = {};
const telegramStatuses = {};
const whatsappUserInfos = {};
const telegramUserInfos = {};

// ---- 1. WhatsApp Connection (baileys) ----
async function connectWhatsApp(companyId) {
  if (!companyId) return;
  whatsappStatuses[companyId] = 'connecting';
  currentWhatsAppQRs[companyId] = null;

  const waPath = path.join(SESSIONS_DIR, companyId, 'whatsapp');
  const { state, saveCreds } = await useMultiFileAuthState(waPath);

  try {
    const sock = makeWASocket({
      auth: state,
      printQRInTerminal: false
    });
    whatsappSockets[companyId] = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        currentWhatsAppQRs[companyId] = await QRCode.toDataURL(qr);
        whatsappStatuses[companyId] = 'qr_ready';
        console.log(`[WhatsApp - ${companyId}] QR Code generated, ready to scan.`);
      }

      if (connection === 'close') {
        const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
        whatsappStatuses[companyId] = 'disconnected';
        currentWhatsAppQRs[companyId] = null;
        whatsappUserInfos[companyId] = null;
        console.log(`[WhatsApp - ${companyId}] WhatsApp connection closed. Reconnecting:`, shouldReconnect);
        if (shouldReconnect) connectWhatsApp(companyId);
      } else if (connection === 'open') {
        whatsappStatuses[companyId] = 'connected';
        currentWhatsAppQRs[companyId] = null;

        const userJid = sock.user.id;
        const userInfo = {
          name: sock.user.name || 'WhatsApp User',
          phone: userJid.split(':')[0],
          avatar: 'WA'
        };
        whatsappUserInfos[companyId] = userInfo;

        syncProfileToDB(companyId, 'whatsapp', userInfo);
        console.log(`[WhatsApp - ${companyId}] WhatsApp successfully connected! User:`, userInfo.name);
      }
    });

    // Real-time message listener for personal auto-reply on WhatsApp DMs!
    sock.ev.on('messages.upsert', async (m) => {
      if (m.type !== 'notify') return;

      for (const msg of m.messages) {
        const remoteJid = msg.key.remoteJid;
        if (!remoteJid || remoteJid === 'status@broadcast') continue;

        const isGroupChat = remoteJid.endsWith('@g.us');
        const participantJid = isGroupChat ? (msg.key.participant || msg.participant || '') : remoteJid;
        if (!participantJid) continue;

        const myJid = sock.user ? (sock.user.id || '') : '';
        const myPhone = myJid.split('@')[0].split(':')[0];
        const senderPhone = participantJid.split('@')[0].split(':')[0];
        const isSelfChat = !isGroupChat && myPhone && (senderPhone === myPhone);

        if (msg.key.fromMe && !isSelfChat) continue;
        if (!msg.message) continue;

        const text = msg.message.conversation ||
                     msg.message.extendedTextMessage?.text ||
                     msg.message.imageMessage?.caption ||
                     msg.message.videoMessage?.caption ||
                     '';

        if (!text) continue;

        console.log(`[WhatsApp - ${companyId}] Processing ` + (isGroupChat ? 'group' : 'direct') + ' message from ' + senderPhone + ': "' + text + '"');
        const db = readDB();
        const senderEmployee = findEmployeeByMessenger('whatsapp', senderPhone, db, companyId);
        const resolvedCompanyId = companyId;
        const activeSession = getActiveSessionForCompany(db, resolvedCompanyId);
        const currentSeatParticipant = activeSession?.participants?.[activeSession.currentSeatIndex] || null;

        const conversationId = 'whatsapp:' + (isGroupChat ? remoteJid : (senderPhone || remoteJid));
        const history = getConversationHistory(conversationId);

        const context = {
          channel: isGroupChat ? 'WhatsApp group' : 'WhatsApp',
          history,
          senderName: senderEmployee ? senderEmployee.name : senderPhone,
          receiverName: currentSeatParticipant ? currentSeatParticipant.name : null
        };

        const analysis = await analyzeTextWithAI(text, context);
        const communication = recordIncomingCommunication({
          db,
          companyId,
          activeSession,
          currentSeatPart: currentSeatParticipant,
          channel: 'WhatsApp',
          conversationId,
          conversationType: isGroupChat ? 'group' : 'direct',
          externalMessageId: msg.key.id || null,
          employee: senderEmployee,
          senderId: senderPhone,
          senderName: senderEmployee ? senderEmployee.name : senderPhone,
          text,
          analysis
        });

        rememberConversationMessage(conversationId, 'user', text);

        const replyText = analysis.replyText || '';
        const shouldReply = replyText && (!isGroupChat || communication.status !== 'approved');
        if (!shouldReply) {
          if (!replyText) console.warn('[WhatsApp] AI returned no replyText; skipping auto-reply.');
          continue;
        }

        console.log('[WhatsApp] Replying: "' + replyText.slice(0, 80) + '..."');
        await sock.sendMessage(remoteJid, { text: replyText });
        rememberConversationMessage(conversationId, 'assistant', replyText);
      }
    });

  } catch (err) {
    console.error('Failed to initialize WhatsApp connection:', err);
    whatsappStatus = 'disconnected';
  }
}

// ---- 2. Telegram Userbot Connection (GramJS) ----
async function connectTelegram(companyId) {
  if (!companyId) return;
  telegramStatuses[companyId] = 'connecting';
  currentTelegramQRs[companyId] = null;

  try {
    let sessionStr = '';
    const companySessionDir = path.join(SESSIONS_DIR, companyId, 'telegram');
    const sessionFile = path.join(companySessionDir, 'session.txt');
    
    if (fs.existsSync(sessionFile)) {
      sessionStr = fs.readFileSync(sessionFile, 'utf8').trim();
    } else {
      fs.mkdirSync(companySessionDir, { recursive: true });
    }

    const session = new StringSession(sessionStr);
    const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
      connectionRetries: 5
    });
    telegramClients[companyId] = client;

    await client.connect();

    // If we don't have a saved session or client is not authorized, trigger QR code login
    if (!sessionStr || !(await client.isUserAuthorized())) {
      console.log(`[Telegram - ${companyId}] Client not authorized. Initiating QR code login...`);
      await client.signInUserWithQrCode(
        { apiId: TG_API_ID, apiHash: TG_API_HASH },
        {
          onError: (err) => {
            console.error(`[Telegram - ${companyId}] Telegram sign-in error:`, err);
            telegramStatuses[companyId] = 'disconnected';
            currentTelegramQRs[companyId] = null;
          },
          qrCode: async (code) => {
            try {
              if (!code || !code.token) {
                throw new Error('Telegram login token is missing in qrCode callback');
              }
              const loginUrl = `tg://login?token=${code.token.toString('base64url')}`;
              currentTelegramQRs[companyId] = await QRCode.toDataURL(loginUrl);
              telegramStatuses[companyId] = 'qr_ready';
              console.log(`[Telegram - ${companyId}] Telegram QR Code generated, scan in settings.`);
            } catch (callbackErr) {
              console.error(`[Telegram - ${companyId}] Error in Telegram qrCode callback:`, callbackErr);
              telegramStatuses[companyId] = 'disconnected';
              currentTelegramQRs[companyId] = null;
            }
          }
        }
      );
    }

    telegramStatuses[companyId] = 'connected';
    currentTelegramQRs[companyId] = null;

    const me = await client.getMe();
    const userInfo = {
      name: `${me.firstName || ''} ${me.lastName || ''}`.trim() || 'Telegram User',
      phone: me.phone || me.username || 'Telegram Account',
      avatar: 'TG'
    };
    telegramUserInfos[companyId] = userInfo;

    // Save the authorized session string to file
    const newSessionStr = client.session.save();
    fs.writeFileSync(sessionFile, newSessionStr, 'utf8');

    syncProfileToDB(companyId, 'telegram', userInfo);
    console.log(`[Telegram - ${companyId}] Telegram Userbot successfully connected! Me:`, userInfo.name);

    // Telegram incoming message event handler
    client.addEventHandler(async (event) => {
      const message = event.message;
      if (!message || !message.peerId) return;

      const peerClass = message.peerId.className;
      const isDirect = peerClass === 'PeerUser';
      const isGroupChat = peerClass === 'PeerChat' || peerClass === 'PeerChannel';
      if (!isDirect && !isGroupChat) return;

      const clientMe = await client.getMe();
      const isSavedMessages = isDirect && message.peerId.userId?.toString() === clientMe.id.toString();
      if (message.out && !isSavedMessages) return;

      const senderId = message.senderId ? message.senderId.toString() : clientMe.id.toString();
      const text = message.text;
      if (!text) return;

      let senderUsername = senderId;
      let senderName = senderId;
      try {
        const senderEntity = typeof message.getSender === 'function'
          ? await message.getSender()
          : await client.getEntity(message.peerId);
        if (senderEntity) {
          senderUsername = senderEntity.username || senderUsername;
          senderName = [senderEntity.firstName, senderEntity.lastName].filter(Boolean).join(' ') || 
                       senderEntity.title || senderUsername;
        }
      } catch (e) {
        // failed to get entity details, fallback to IDs
      }

      console.log(`[Telegram - ${companyId}] Received ` + (isGroupChat ? 'group' : 'direct') + ' message from ' + senderUsername + ': "' + text + '"');
      const db = readDB();
      const senderEmployee = findEmployeeByMessenger('telegram', senderUsername, db, companyId)
        || findEmployeeByMessenger('telegram', senderId, db, companyId);
      
      const resolvedCompanyId = companyId;
      const activeSession = getActiveSessionForCompany(db, resolvedCompanyId);
      const currentSeatParticipant = activeSession?.participants?.[activeSession.currentSeatIndex] || null;

      const peerKey = isGroupChat ? (message.peerId.chatId || message.peerId.channelId || senderId) : senderId;
      const conversationId = 'telegram:' + (isGroupChat ? peerClass + ':' + peerKey : peerKey);
      const history = getConversationHistory(conversationId);

      const context = {
        channel: isGroupChat ? 'Telegram group' : 'Telegram',
        history,
        senderName: senderEmployee ? senderEmployee.name : senderName,
        receiverName: currentSeatParticipant ? currentSeatParticipant.name : null
      };

      const analysis = await analyzeTextWithAI(text, context);
      const communication = recordIncomingCommunication({
        db,
        companyId: resolvedCompanyId,
        activeSession,
        currentSeatPart: currentSeatParticipant,
        senderName: senderEmployee ? senderEmployee.name : senderName,
        senderEmployee,
        senderId: senderId,
        text,
        analysis,
        channel: isGroupChat ? 'Telegram group' : 'Telegram',
        conversationId,
        conversationType: isGroupChat ? 'group' : 'direct',
        externalMessageId: message.id ? 'tg:' + peerKey + ':' + message.id : null
      });

      rememberConversationMessage(conversationId, 'user', text);

      const replyText = analysis.replyText || '';
      const shouldReply = replyText && (!isGroupChat || communication.status !== 'approved');
      if (!shouldReply) {
        if (!replyText) console.warn(`[Telegram - ${companyId}] AI returned no replyText; skipping auto-reply.`);
        return;
      }

      await client.sendMessage(message.peerId, { message: replyText });
      rememberConversationMessage(conversationId, 'assistant', replyText);
    });

  } catch (err) {
    console.error(`Failed to initialize Telegram Userbot for company ${companyId}:`, err);
    telegramStatuses[companyId] = 'disconnected';
    currentTelegramQRs[companyId] = null;
  }
}

// Sync profile to db.json
function syncProfileToDB(companyId, messenger, info) {
  if (!companyId) return;
  const db = readDB();
  const existingIndex = db.numbers.findIndex(n => 
    n.phone === info.phone && 
    n.messengers.includes(messenger) && 
    n.companyId === companyId
  );

  const profileItem = {
    id: `prof_${Date.now()}`,
    companyId: companyId,
    phone: info.phone,
    label: `${info.name} (${messenger === 'whatsapp' ? 'WA' : 'TG'})`,
    messengers: [messenger],
    status: 'active'
  };

  if (existingIndex >= 0) {
    db.numbers[existingIndex] = profileItem;
  } else {
    db.numbers.push(profileItem);
  }

  writeDB(db);
}

// ---- Connection API routes ----
app.post('/api/connect/whatsapp', authenticateToken, (req, res) => {
  const companyId = req.user.companyId;
  const status = whatsappStatuses[companyId] || 'disconnected';
  if (status === 'disconnected') {
    connectWhatsApp(companyId);
  }
  res.json({ status: whatsappStatuses[companyId] || 'connecting' });
});

app.post('/api/connect/telegram', authenticateToken, (req, res) => {
  const companyId = req.user.companyId;
  const status = telegramStatuses[companyId] || 'disconnected';
  if (status === 'disconnected') {
    connectTelegram(companyId);
  }
  res.json({ status: telegramStatuses[companyId] || 'connecting' });
});

app.get('/api/connect/status', authenticateToken, (req, res) => {
  const companyId = req.user.companyId;
  res.json({
    whatsapp: {
      status: whatsappStatuses[companyId] || 'disconnected',
      qr: currentWhatsAppQRs[companyId] || null,
      user: whatsappUserInfos[companyId] || null
    },
    telegram: {
      status: telegramStatuses[companyId] || 'disconnected',
      qr: currentTelegramQRs[companyId] || null,
      user: telegramUserInfos[companyId] || null
    }
  });
});

app.post('/api/connect/reset', authenticateToken, (req, res) => {
  const companyId = req.user.companyId;
  const { messenger } = req.body;

  if (messenger === 'whatsapp') {
    const socket = whatsappSockets[companyId];
    if (socket) {
      try { socket.logout(); } catch (e) {}
      delete whatsappSockets[companyId];
    }
    whatsappStatuses[companyId] = 'disconnected';
    currentWhatsAppQRs[companyId] = null;
    whatsappUserInfos[companyId] = null;

    const waPath = path.join(SESSIONS_DIR, companyId, 'whatsapp');
    if (fs.existsSync(waPath)) {
      fs.rmSync(waPath, { recursive: true, force: true });
    }
  } else if (messenger === 'telegram') {
    const client = telegramClients[companyId];
    if (client) {
      try { client.disconnect(); } catch (e) {}
      delete telegramClients[companyId];
    }
    telegramStatuses[companyId] = 'disconnected';
    currentTelegramQRs[companyId] = null;
    telegramUserInfos[companyId] = null;

    const tgPath = path.join(SESSIONS_DIR, companyId, 'telegram');
    if (fs.existsSync(tgPath)) {
      fs.rmSync(tgPath, { recursive: true, force: true });
    }
  }
  res.json({ success: true });
});

app.get('/api/settings/apikey/status', (req, res) => {
  res.json({
    configured: !!process.env.GEMINI_API_KEY,
    provider: 'Gemini',
    model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen'
  });
});

// ---- Employee Profiles Recalculation ----
function recalculateEmployeeProfiles(companyId) {
  const db = readDB();
  if (!db.employeeProfiles) db.employeeProfiles = [];

  const companyEmployees = db.users.filter(u => u.companyId === companyId && u.role === 'employee');
  const completedSessions = db.sessions.filter(s => s.companyId === companyId && s.status === 'completed');
  const companyCommunications = (db.communications || []).filter(c => c.companyId === companyId);
  const companyTasks = (db.tasks || []).filter(t => t.companyId === companyId);

  for (const emp of companyEmployees) {
    const profileIndex = db.employeeProfiles.findIndex(p => p.userId === emp.id && p.companyId === companyId);
    const empStatements = [];
    let sessionsCount = 0;
    let lastSessionDate = null;
    const history = [];

    for (const session of completedSessions) {
      const isParticipant = (session.participants || []).some(p => p.id === emp.id || p.userId === emp.id);
      const statementsAboutEmp = (session.statements || []).filter(s =>
        (s.to === emp.id || s.toUserId === emp.id) &&
        isAcceptedStatus(s.status) &&
        s.aiAnalysis
      );

      if (isParticipant || statementsAboutEmp.length > 0) {
        sessionsCount++;
        if (!lastSessionDate || new Date(session.date) > new Date(lastSessionDate)) {
          lastSessionDate = session.date;
        }

        const sessionScores = Object.fromEntries(getCriteriaKeys().map(key => [key, []]));
        for (const stmt of statementsAboutEmp) {
          empStatements.push(stmt);
          const scores = normalizeScores(stmt.aiAnalysis.scores);
          for (const key of getCriteriaKeys()) {
            if (scores[key] !== null) sessionScores[key].push(scores[key]);
          }
        }

        const sessionAvgScores = {};
        for (const key of getCriteriaKeys()) {
          sessionAvgScores[key] = sessionScores[key].length > 0
            ? sessionScores[key].reduce((a, b) => a + b, 0) / sessionScores[key].length
            : null;
        }

        history.push({
          sessionId: session.id,
          sessionName: session.name,
          date: session.date,
          scores: sessionAvgScores,
          feedbackCount: statementsAboutEmp.length
        });
      }
    }

    const directCommunications = companyCommunications.filter(c =>
      c.fromUserId === emp.id &&
      !c.sourceSessionId &&
      c.analysis
    );
    const assignedTasks = companyTasks.filter(t => t.assignedToUserId === emp.id);
    const completedTasksCount = assignedTasks.filter(t => t.status === 'completed').length;
    const failedTasksCount = assignedTasks.filter(t => t.status === 'failed').length;
    const pendingTasksCount = assignedTasks.filter(t => !t.status || t.status === 'detected').length;

    const overallScores = Object.fromEntries(getCriteriaKeys().map(key => [key, []]));
    const strengthsCount = {};
    const growthCount = {};

    const collectAnalysis = (analysis, includeStrengths = true) => {
      const scores = normalizeScores(analysis?.scores);
      for (const key of getCriteriaKeys()) {
        if (scores[key] !== null) overallScores[key].push(scores[key]);
      }

      if (!includeStrengths) return;
      for (const str of normalizeStringList(analysis?.strengths)) {
        strengthsCount[str] = (strengthsCount[str] || 0) + 1;
      }
      for (const ga of normalizeStringList(analysis?.growthAreas)) {
        growthCount[ga] = (growthCount[ga] || 0) + 1;
      }
      if (normalizeVerdict(analysis?.verdict) === 'нарушение') {
        const label = analysis?.violationType || analysis?.category || 'Нарушение правил коммуникации';
        growthCount[label] = (growthCount[label] || 0) + 1;
      }
    };

    for (const stmt of empStatements) collectAnalysis(stmt.aiAnalysis);
    for (const comm of directCommunications) collectAnalysis(comm.analysis);

    // Factor task completion status into reliability score
    for (const task of assignedTasks) {
      if (task.status === 'completed') {
        overallScores.reliability.push(1.0);
      } else if (task.status === 'failed') {
        overallScores.reliability.push(0.0);
      }
    }

    const aggregatedScores = {};
    for (const key of getCriteriaKeys()) {
      const vals = overallScores[key];
      const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0.5;

      let trend = 'stable';
      if (history.length >= 2) {
        const sortedHistory = [...history].sort((a, b) => new Date(a.date) - new Date(b.date));
        const lastVal = sortedHistory[sortedHistory.length - 1].scores[key];
        const prevVal = sortedHistory[sortedHistory.length - 2].scores[key];
        if (lastVal !== undefined && lastVal !== null && prevVal !== undefined && prevVal !== null) {
          if (lastVal - prevVal > 0.05) trend = 'up';
          else if (prevVal - lastVal > 0.05) trend = 'down';
        }
      }

      aggregatedScores[key] = {
        avg: parseFloat(avg.toFixed(2)),
        trend,
        count: vals.length
      };
    }

    const strengths = Object.keys(strengthsCount).sort((a, b) => strengthsCount[b] - strengthsCount[a]).slice(0, 3);
    const growthAreas = Object.keys(growthCount).sort((a, b) => growthCount[b] - growthCount[a]).slice(0, 3);
    const latestCommunicationDate = directCommunications
      .map(c => c.createdAt)
      .filter(Boolean)
      .sort((a, b) => new Date(b) - new Date(a))[0] || null;

    const profileData = {
      userId: emp.id,
      companyId: emp.companyId,
      aggregatedScores,
      strengths,
      growthAreas,
      totalFeedbackReceived: empStatements.length,
      totalSessionsParticipated: sessionsCount,
      totalCommunicationsAnalyzed: directCommunications.length,
      totalTasksDetected: assignedTasks.length,
      completedTasksCount,
      failedTasksCount,
      pendingTasksCount,
      lastSessionDate,
      latestCommunicationDate,
      history: history.sort((a, b) => new Date(b.date) - new Date(a.date)),
      communicationHistory: directCommunications
        .slice()
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 20)
        .map(c => ({
          id: c.id,
          date: c.createdAt,
          channel: c.channel,
          text: c.text,
          status: c.status,
          analysis: c.analysis
        }))
    };

    if (profileIndex >= 0) {
      db.employeeProfiles[profileIndex] = profileData;
    } else {
      db.employeeProfiles.push(profileData);
    }
  }

  writeDB(db);
}

// ---- Auth API ----
app.post('/api/auth/register', (req, res) => {
  const db = readDB();
  const { name, email, password, companyName } = req.body;
  if (!name || !email || !password || !companyName) {
    return res.status(400).json({ error: 'Name, email, password, and companyName are required' });
  }

  const existing = db.users.find(u => u.email === email);
  if (existing) return res.status(400).json({ error: 'User with this email already exists' });

  const companyId = 'comp_' + Date.now();
  const newCompany = {
    id: companyId,
    name: companyName,
    description: '',
    industry: '',
    values: ''
  };
  db.companies.push(newCompany);

  const hashedPassword = bcrypt.hashSync(password, 10);
  const newUser = {
    id: 'user_' + Date.now(),
    name,
    email,
    password: hashedPassword,
    role: 'admin',
    companyId,
    createdAt: new Date().toISOString()
  };
  db.users.push(newUser);
  
  db.activeCompanyId = companyId;
  db.company = newCompany;

  writeDB(db);

  const token = jwt.sign({ id: newUser.id, role: newUser.role, companyId: newUser.companyId }, JWT_SECRET, { expiresIn: '24h' });
  res.json({ token, user: { id: newUser.id, name: newUser.name, email: newUser.email, role: newUser.role, companyId: newUser.companyId, onboardingCompleted: false } });
});

app.post('/api/auth/login', (req, res) => {
  const db = readDB();
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

  const candidates = db.users.filter(u => u.email === email);
  const user = candidates.find(u => bcrypt.compareSync(password, u.password));
  if (!user) return res.status(400).json({ error: 'Invalid email or password' });

  const token = jwt.sign({ id: user.id, role: user.role, companyId: user.companyId }, JWT_SECRET, { expiresIn: '24h' });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId, onboardingCompleted: !!user.onboardingCompleted } });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId, onboardingCompleted: !!user.onboardingCompleted });
});

// ---- User Onboarding API ----
app.post('/api/users/complete-onboarding', authenticateToken, (req, res) => {
  const db = readDB();
  const userIndex = db.users.findIndex(u => u.id === req.user.id);
  if (userIndex === -1) return res.status(404).json({ error: 'User not found' });
  
  db.users[userIndex].onboardingCompleted = true;
  writeDB(db);
  
  res.json({ success: true });
});

// ---- Tasks Status Update API ----
app.post('/api/tasks/:id/status', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const { status } = req.body;
  
  if (!['completed', 'failed', 'detected'].includes(status)) {
    return res.status(400).json({ error: 'Invalid task status. Must be completed, failed, or detected.' });
  }

  const taskIndex = db.tasks.findIndex(t => t.id === req.params.id && t.companyId === req.user.companyId);
  if (taskIndex === -1) {
    return res.status(404).json({ error: 'Task not found' });
  }

  db.tasks[taskIndex].status = status;
  writeDB(db);

  recalculateEmployeeProfiles(req.user.companyId);

  res.json({ success: true, task: db.tasks[taskIndex] });
});

// ---- General AI API ----
app.post('/api/analyze', authenticateToken, async (req, res) => {
  const { text, context = {} } = req.body;
  if (!text) return res.status(400).json({ error: 'Text required' });
  try {
    const result = await analyzeTextWithAI(text, {
      ...context,
      companyId: req.user.companyId,
      channel: context.channel || 'Веб-интерфейс'
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/call-ai', authenticateToken, async (req, res) => {
  const { messages, options } = req.body;
  if (!Array.isArray(messages)) return res.status(400).json({ error: 'Messages must be an array' });
  try {
    const content = await getChatCompletion(messages, options);
    res.json({ content });
  } catch (err) {
    console.error('[API] call-ai error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---- Sessions API ----
app.get('/api/sessions', authenticateToken, (req, res) => {
  const db = readDB();
  res.json(db.sessions.filter(s => s.companyId === req.user.companyId));
});

app.get('/api/sessions/:id', authenticateToken, (req, res) => {
  const db = readDB();
  const session = db.sessions.find(s => s.id === req.params.id && s.companyId === req.user.companyId);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json(session);
});

app.post('/api/sessions', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const session = req.body;
  session.companyId = req.user.companyId;
  session.createdBy = req.user.id;

  if (!session.statements) session.statements = [];
  if (!session.incidents) session.incidents = [];
  if (!session.participants) session.participants = [];
  if (session.currentSeatIndex === undefined) session.currentSeatIndex = 0;
  if (!session.createdAt) session.createdAt = new Date().toISOString();

  const index = db.sessions.findIndex(s => s.id === session.id);
  if (index >= 0) {
    const existing = db.sessions[index];
    session.statements = mergeArraysById(existing.statements || [], session.statements || []);
    session.incidents = mergeArraysById(existing.incidents || [], session.incidents || []);
    db.sessions[index] = session;
  } else {
    db.sessions.push(session);
  }

  syncSessionCommunications(db, session);
  writeDB(db);
  res.json(session);
});

app.post('/api/sessions/:id/statements', authenticateToken, requireAdmin, async (req, res) => {
  const db = readDB();
  const session = db.sessions.find(s => s.id === req.params.id && s.companyId === req.user.companyId);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  const { fromUserId, toUserId, text } = req.body;
  if (!fromUserId || !toUserId || !text) {
    return res.status(400).json({ error: 'fromUserId, toUserId, and text are required' });
  }

  const sender = db.users.find(u => u.id === fromUserId);
  const receiver = db.users.find(u => u.id === toUserId);

  if (!sender || !receiver) return res.status(404).json({ error: 'Sender or receiver user not found' });

  try {
    const analysis = normalizeAIAnalysis(await analyzeTextWithAI(text, {
      senderName: sender.name,
      receiverName: receiver.name
    }));

    const statement = {
      id: makeId('stmt'),
      from: fromUserId,
      fromUserId: fromUserId,
      fromName: sender.name,
      to: toUserId,
      toUserId: toUserId,
      toName: receiver.name,
      text: text,
      status: statusFromVerdict(analysis.verdict),
      timestamp: new Date().toISOString(),
      aiAnalysis: analysis
    };

    if (analysis.verdict === 'нарушение') {
      session.incidents.push({
        id: makeId('incident'),
        sourceStatementId: statement.id,
        type: analysis.violationType || 'Общее нарушение',
        text: text,
        speaker: sender.name,
        suggestion: analysis.suggestion || 'Избегайте личных тем',
        timestamp: new Date().toISOString()
      });
    } else {
      session.statements.push(statement);
    }

    saveAnalyzedCommunication(db, {
      companyId: session.companyId,
      channel: 'HotSeat',
      conversationId: session.id,
      conversationType: 'session',
      sourceSessionId: session.id,
      sourceStatementId: statement.id,
      fromUserId,
      fromName: sender.name,
      toUserId,
      toName: receiver.name,
      text,
      analysis,
      status: statement.status,
      createdAt: statement.timestamp
    });

    writeDB(db);
    res.json({ statement, analysis });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sessions/:id/complete', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const sessionIndex = db.sessions.findIndex(s => s.id === req.params.id && s.companyId === req.user.companyId);
  if (sessionIndex === -1) return res.status(404).json({ error: 'Session not found' });

  db.sessions[sessionIndex].status = 'completed';
  db.sessions[sessionIndex].date = new Date().toISOString().split('T')[0];
  writeDB(db);

  recalculateEmployeeProfiles(req.user.companyId);

  res.json({ success: true, session: db.sessions[sessionIndex] });
});

function mergeArraysById(existing, incoming) {
  const merged = [...existing];
  for (const item of incoming) {
    if (item.id && !merged.find(e => e.id === item.id)) {
      merged.push(item);
    }
  }
  return merged;
}

// ---- Numbers API ----
app.get('/api/numbers', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const companyNumbers = db.numbers.filter(n => n.companyId === companyId);
  res.json(companyNumbers);
});

app.post('/api/numbers', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const num = { ...req.body, companyId };
  const index = db.numbers.findIndex(n => n.id === num.id && n.companyId === companyId);
  if (index >= 0) db.numbers[index] = num;
  else db.numbers.push(num);
  writeDB(db);
  res.json(num);
});

app.delete('/api/numbers/:id', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  db.numbers = db.numbers.filter(n => !(n.id === req.params.id && n.companyId === companyId));
  writeDB(db);
  res.json({ success: true });
});

// ---- Employees / Users API ----
app.get('/api/employees', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const employees = db.users.filter(u => u.companyId === companyId && u.role === 'employee');
  
  const legacyEmployees = employees.map(e => ({
    id: e.id,
    name: e.name,
    role: e.position || 'Сотрудник',
    position: e.position || 'Сотрудник',
    email: e.email || '',
    phone: e.phone || '',
    telegram: e.telegram || '',
    companyId: e.companyId
  }));
  
  res.json(legacyEmployees);
});

app.post('/api/employees', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const emp = req.body;
  const companyId = req.user.companyId;

  const targetId = emp.id || 'emp_' + Date.now();
  const phoneNormalized = emp.phone ? normalizePhone(emp.phone) : '';
  const telegramNormalized = emp.telegram ? emp.telegram.replace(/^@/, '') : '';
  
  const existingIndex = db.users.findIndex(u => u.id === targetId);
  const defaultPassword = bcrypt.hashSync('123456', 10);

  const userData = {
    id: targetId,
    name: emp.name,
    email: emp.email || `${targetId}@company.com`,
    password: existingIndex >= 0 ? db.users[existingIndex].password : defaultPassword,
    role: 'employee',
    position: emp.role || emp.position || 'Сотрудник',
    phone: phoneNormalized,
    telegram: telegramNormalized,
    companyId: companyId,
    createdAt: existingIndex >= 0 ? db.users[existingIndex].createdAt : new Date().toISOString()
  };

  if (existingIndex >= 0) {
    db.users[existingIndex] = { ...db.users[existingIndex], ...userData };
  } else {
    db.users.push(userData);
  }

  writeDB(db);
  res.json({
    id: userData.id,
    name: userData.name,
    role: userData.position,
    position: userData.position,
    email: userData.email,
    phone: userData.phone,
    telegram: userData.telegram,
    companyId: userData.companyId
  });
});

app.delete('/api/employees/:id', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  
  const targetUser = db.users.find(u => u.id === req.params.id && u.companyId === companyId);
  if (!targetUser) return res.status(404).json({ error: 'Employee not found' });

  db.users = db.users.filter(u => u.id !== req.params.id);
  db.employeeProfiles = (db.employeeProfiles || []).filter(p => p.userId !== req.params.id);
  
  writeDB(db);
  res.json({ success: true });
});

// ---- Internal Chat API ----
app.get('/api/chat/participants', authenticateToken, (req, res) => {
  const db = readDB();
  const users = getCompanyChatUsers(db, req.user.companyId)
    .filter(user => user.id !== req.user.id)
    .map(toPublicChatUser);

  res.json(users);
});

app.get('/api/chat/conversations', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const users = getCompanyChatUsers(db, companyId).filter(user => user.id !== req.user.id);
  const communications = (db.communications || [])
    .filter(c => c.companyId === companyId && c.channel === 'InternalChat');

  const teamId = getInternalTeamConversationId(companyId);
  const conversations = [summarizeChatConversation({
    id: teamId,
    type: 'group',
    title: 'Общий чат команды',
    participants: getCompanyChatUsers(db, companyId).map(toPublicChatUser)
  }, communications.filter(c => c.conversationId === teamId), req.user)];

  for (const participant of users) {
    const directId = getInternalDirectConversationId(companyId, req.user.id, participant.id);
    conversations.push(summarizeChatConversation({
      id: directId,
      type: 'direct',
      title: participant.name,
      participants: [toPublicChatUser(participant)]
    }, communications.filter(c => c.conversationId === directId), req.user));
  }

  conversations.sort((a, b) => {
    const aTime = a.lastMessage?.createdAt || '1970-01-01T00:00:00.000Z';
    const bTime = b.lastMessage?.createdAt || '1970-01-01T00:00:00.000Z';
    if (a.id === teamId && !a.lastMessage && !b.lastMessage) return -1;
    return new Date(bTime) - new Date(aTime);
  });

  res.json(conversations);
});

app.get('/api/chat/messages', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const conversationId = String(req.query.conversationId || '');
  const limit = Math.min(parseInt(req.query.limit, 10) || 120, 300);

  if (!conversationId) return res.status(400).json({ error: 'conversationId is required' });
  if (!canAccessInternalConversation(req.user, conversationId)) {
    return res.status(403).json({ error: 'Access to this chat is denied' });
  }

  const messages = getInternalChatHistory(db, companyId, conversationId);
  res.json(filterVisibleChatMessages(messages, req.user).slice(-limit));
});

app.post('/api/chat/messages', authenticateToken, async (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const { conversationType, toUserId, text } = req.body;
  const messageText = String(text || '').trim();

  if (!messageText) return res.status(400).json({ error: 'Message text is required' });

  const sender = getCompanyChatUsers(db, companyId).find(user => user.id === req.user.id);
  if (!sender) return res.status(404).json({ error: 'Sender not found' });

  const normalizedType = conversationType === 'group' ? 'group' : 'direct';
  let conversationId;
  let receiver = null;
  let receiverName = 'Команда';

  if (normalizedType === 'group') {
    conversationId = getInternalTeamConversationId(companyId);
  } else {
    if (!toUserId) return res.status(400).json({ error: 'toUserId is required for direct messages' });
    if (toUserId === req.user.id) return res.status(400).json({ error: 'Cannot send a direct message to yourself' });

    receiver = getCompanyChatUsers(db, companyId).find(user => user.id === toUserId);
    if (!receiver) return res.status(404).json({ error: 'Receiver not found' });

    conversationId = getInternalDirectConversationId(companyId, req.user.id, toUserId);
    receiverName = receiver.name;
  }

  const history = getInternalChatHistory(db, companyId, conversationId)
    .slice(-CONVERSATION_MEMORY_LIMIT)
    .map(item => ({
      role: 'user',
      content: `${item.fromName || 'Сотрудник'}: ${item.text}`
    }));

  const analysis = await analyzeTextWithAI(messageText, {
    channel: 'Внутренний чат',
    chatMode: true,
    conversationType: normalizedType,
    history,
    senderName: sender.name,
    receiverName
  });

  const communication = saveAnalyzedCommunication(db, {
    companyId,
    channel: 'InternalChat',
    conversationId,
    conversationType: normalizedType,
    fromUserId: sender.id,
    fromName: sender.name,
    toUserId: receiver?.id || null,
    toName: receiver?.name || null,
    receiverEmployee: receiver,
    text: messageText,
    analysis,
    createdAt: new Date().toISOString()
  });

  writeDB(db);
  recalculateEmployeeProfiles(companyId);

  rememberConversationMessage(conversationId, 'user', `${sender.name}: ${messageText}`);
  if (analysis.replyText) rememberConversationMessage(conversationId, 'assistant', analysis.replyText);

  res.status(201).json(communication);
});
// ---- Company API ----
app.get('/api/company', authenticateToken, (req, res) => {
  const db = readDB();
  const company = db.companies.find(c => c.id === req.user.companyId);
  const companyData = company || { id: req.user.companyId, name: '', description: '', industry: '', values: '' };
  
  res.json({
    activeCompany: companyData,
    companies: [companyData],
    activeCompanyId: req.user.companyId
  });
});

app.post('/api/company', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const { name, description, industry, values } = req.body;
  const companyId = req.user.companyId;
  
  let companyIndex = db.companies.findIndex(c => c.id === companyId);
  const companyData = {
    id: companyId,
    name: name || '',
    description: description || '',
    industry: industry || '',
    values: values || ''
  };
  
  if (companyIndex >= 0) {
    db.companies[companyIndex] = companyData;
  } else {
    db.companies.push(companyData);
  }
  
  db.activeCompanyId = companyId;
  db.company = companyData;

  writeDB(db);
  res.json({
    success: true,
    company: companyData,
    companies: [companyData],
    activeCompanyId: companyId
  });
});

app.post('/api/company/select', authenticateToken, (req, res) => {
  // Bound to their company, select is dummy success
  res.json({ success: true });
});

// ---- Individual and Team Analytics API ----
app.get('/api/users/:id/profile', authenticateToken, (req, res) => {
  if (req.user.role === 'employee' && req.user.id !== req.params.id) {
    return res.status(403).json({ error: 'Access denied to other employee profiles' });
  }

  const db = readDB();
  const profile = db.employeeProfiles.find(p => p.userId === req.params.id && p.companyId === req.user.companyId);
  
  if (!profile) {
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    
    const emptyProfile = {
      userId: user.id,
      companyId: user.companyId,
      aggregatedScores: {
        communication: { avg: 0.5, trend: 'stable', count: 0 },
        teamwork: { avg: 0.5, trend: 'stable', count: 0 },
        reliability: { avg: 0.5, trend: 'stable', count: 0 },
        quality: { avg: 0.5, trend: 'stable', count: 0 },
        initiative: { avg: 0.5, trend: 'stable', count: 0 },
        leadership: { avg: 0.5, trend: 'stable', count: 0 }
      },
      strengths: [],
      growthAreas: [],
      totalFeedbackReceived: 0,
      totalSessionsParticipated: 0,
      history: []
    };
    return res.json(emptyProfile);
  }

  res.json(profile);
});

app.get('/api/users/:id/feedback-history', authenticateToken, (req, res) => {
  if (req.user.role === 'employee' && req.user.id !== req.params.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const db = readDB();
  const feedback = [];
  const completedSessions = db.sessions.filter(s => s.companyId === req.user.companyId && s.status === 'completed');
  
  for (const session of completedSessions) {
    const statements = (session.statements || []).filter(s => 
      (s.to === req.params.id || s.toUserId === req.params.id) && isAcceptedStatus(s.status)
    );
    for (const stmt of statements) {
      feedback.push({
        id: stmt.id,
        sessionName: session.name,
        date: session.date,
        text: stmt.text,
        aiAnalysis: stmt.aiAnalysis,
        fromName: stmt.fromName || 'Коллега'
      });
    }
  }

  res.json(feedback);
});

app.get('/api/communications', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
  let communications = (db.communications || []).filter(c => c.companyId === companyId);

  if (req.user.role === 'employee') {
    communications = communications.filter(c => c.fromUserId === req.user.id || c.toUserId === req.user.id);
  }

  communications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(communications.slice(0, limit));
});

app.get('/api/tasks', authenticateToken, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;
  let tasks = (db.tasks || []).filter(t => t.companyId === companyId);

  if (req.user.role === 'employee') {
    tasks = tasks.filter(t => t.assignedToUserId === req.user.id || t.assignedByUserId === req.user.id);
  }

  tasks.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(tasks);
});

app.get('/api/analytics/team', authenticateToken, requireAdmin, (req, res) => {
  const db = readDB();
  const companyId = req.user.companyId;

  const employees = db.users.filter(u => u.companyId === companyId && u.role === 'employee');
  const profiles = db.employeeProfiles.filter(p => p.companyId === companyId);
  const completedSessions = db.sessions.filter(s => s.companyId === companyId && s.status === 'completed');
  const communications = (db.communications || []).filter(c => c.companyId === companyId);
  const tasks = (db.tasks || []).filter(t => t.companyId === companyId);

  const teamScores = Object.fromEntries(getCriteriaKeys().map(key => [key, []]));
  for (const p of profiles) {
    for (const key of getCriteriaKeys()) {
      const val = p.aggregatedScores?.[key];
      if (val && val.count > 0) teamScores[key].push(val.avg);
    }
  }

  const averageScores = {};
  for (const key of getCriteriaKeys()) {
    averageScores[key] = teamScores[key].length > 0
      ? parseFloat((teamScores[key].reduce((a, b) => a + b, 0) / teamScores[key].length).toFixed(2))
      : 0.5;
  }

  const heatmap = {};
  const bumpHeatmap = (fromId, toId) => {
    if (!fromId || !toId || fromId === toId) return;
    const key = fromId + '_' + toId;
    heatmap[key] = (heatmap[key] || 0) + 1;
  };

  for (const session of completedSessions) {
    for (const stmt of (session.statements || [])) {
      if (isAcceptedStatus(stmt.status)) {
        bumpHeatmap(stmt.fromUserId || stmt.from, stmt.toUserId || stmt.to);
      }
    }
  }

  for (const comm of communications) {
    if (isAcceptedStatus(comm.status)) {
      bumpHeatmap(comm.fromUserId, comm.toUserId);
    }
  }

  const strengthsCount = {};
  const growthCount = {};
  for (const p of profiles) {
    for (const str of (p.strengths || [])) strengthsCount[str] = (strengthsCount[str] || 0) + 1;
    for (const ga of (p.growthAreas || [])) growthCount[ga] = (growthCount[ga] || 0) + 1;
  }

  const topStrengths = Object.keys(strengthsCount).sort((a, b) => strengthsCount[b] - strengthsCount[a]).slice(0, 5);
  const topGrowthAreas = Object.keys(growthCount).sort((a, b) => growthCount[b] - growthCount[a]).slice(0, 5);

  const conversationStats = communications.reduce((acc, item) => {
    const type = item.conversationType || 'direct';
    acc[type] = (acc[type] || 0) + 1;
    return acc;
  }, { direct: 0, group: 0, session: 0 });

  const communicationStatus = communications.reduce((acc, item) => {
    const status = item.status || 'unknown';
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, { approved: 0, needs_correction: 0, rejected: 0 });

  const taskStats = tasks.reduce((acc, task) => {
    const status = task.status || 'detected';
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, { detected: 0, completed: 0, failed: 0 });

  const totalSessionIncidents = completedSessions.reduce((sum, session) => sum + (session.incidents || []).length, 0);
  const rejectedCommunications = communications.filter(c => c.status === 'rejected').length;

  res.json({
    averageScores,
    heatmap,
    topStrengths,
    topGrowthAreas,
    conversationStats,
    communicationStatus,
    taskStats,
    recentTasks: tasks.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 10),
    recentCommunications: communications.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 10),
    totalSessions: completedSessions.length,
    totalEmployees: employees.length,
    totalCommunications: communications.length,
    totalTasks: tasks.length,
    totalIncidents: totalSessionIncidents + rejectedCommunications
  });
});


// Start server
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.listen(PORT, async () => {
  console.log(`=================================================`);
  console.log(`HOT SEAT HR SERVER running on http://localhost:${PORT}`);
  console.log(`=================================================`);
  console.log(`[AI] Gemini API key configured: ${!!process.env.GEMINI_API_KEY}`);

  // Auto-reconnect saved sessions for all companies
  try {
    if (fs.existsSync(SESSIONS_DIR)) {
      const companyDirs = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);

      for (const companyId of companyDirs) {
        const waCreds = path.join(SESSIONS_DIR, companyId, 'whatsapp', 'creds.json');
        if (fs.existsSync(waCreds)) {
          console.log(`[WhatsApp - ${companyId}] Credentials found. Auto-reconnecting...`);
          connectWhatsApp(companyId);
        }

        const tgSession = path.join(SESSIONS_DIR, companyId, 'telegram', 'session.txt');
        if (fs.existsSync(tgSession)) {
          console.log(`[Telegram - ${companyId}] Session found. Auto-reconnecting...`);
          connectTelegram(companyId);
        }
      }
    }
  } catch (err) {
    console.error('[Startup] Error during auto-reconnect:', err);
  }
});
