'use strict';

const http = require('node:http');

const PORT = Number.parseInt(process.env.PORT || '8081', 10);
const HOST = process.env.HOST || '0.0.0.0';

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function detectCefr(text) {
  const match = text.match(/\b(A1|A2|B1|B2|C1)\b/);
  return match ? match[1] : 'A2';
}

function detectTopic(text) {
  const match = text.match(/topic\s*[:=]\s*([^\r\n;]+)/i);
  return match && match[1].trim() ? match[1].trim() : 'everyday English communication';
}

function detectInt(text, regex, min, max, fallback) {
  const match = text.match(regex);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (!Number.isNaN(parsed)) {
      return Math.min(max, Math.max(min, parsed));
    }
  }
  return fallback;
}

function detectReadingSubMode(text) {
  const match = text.match(/subMode\s*[:=]\s*(Comprehension|Vocabulary|SentenceStructure)/i);
  if (match) {
    const val = match[1].toLowerCase();
    if (val === 'vocabulary') return 'Vocabulary';
    if (val === 'sentencestructure') return 'SentenceStructure';
    return 'Comprehension';
  }
  const lower = text.toLowerCase();
  if (lower.includes('sentencestructure')) return 'SentenceStructure';
  if (lower.includes('vocabulary')) return 'Vocabulary';
  return 'Comprehension';
}

function detectTaskType(text) {
  const match = text.match(/taskType\s*[:=]\s*(GuidedEmail|Story|Email|Article|Essay|Report|Proposal)/i);
  return match ? match[1] : null;
}

function repeatItems(templates, count) {
  const result = [];
  for (let i = 0; i < count; i++) {
    const base = templates[i % templates.length];
    result.push(
      i < templates.length
        ? base
        : { ...base, prompt: `Q${i + 1}: ${base.prompt}` }
    );
  }
  return result;
}

function buildListeningQuestions(cefr, count) {
  const templates = [
    {
      type: 'Mcq',
      prompt: `[${cefr}] Where is Speaker B going for a meeting?`,
      options: ['Near the central library', 'At the train museum', 'Inside the airport'],
      correctAnswer: 'Near the central library',
      explanation: 'Speaker B explicitly mentions a meeting near the central library at ten.',
    },
    {
      type: 'GapFill',
      prompt: `[${cefr}] They plan to buy tickets at the ___ before going to platform two.`,
      options: [],
      correctAnswer: 'machine',
      explanation: 'Speaker A suggests buying tickets at the machine.',
    },
    {
      type: 'Mcq',
      prompt: `[${cefr}] What time does the train leave?`,
      options: ["Nine o'clock", "Ten o'clock", "Eight o'clock"],
      correctAnswer: "Nine o'clock",
      explanation: 'Speaker A asks about taking the nine o clock train.',
    },
    {
      type: 'GapFill',
      prompt: `[${cefr}] Speaker B will visit the new ___ after the meeting.`,
      options: [],
      correctAnswer: 'bookshop',
      explanation: 'Speaker B mentions visiting the new bookshop afterwards.',
    },
    {
      type: 'Mcq',
      prompt: `[${cefr}] Why should they bring a student card?`,
      options: ['To get a discount', 'To enter the library', 'To open the locker'],
      correctAnswer: 'To get a discount',
      explanation: 'Speaker A reminds Speaker B to bring a student card for the discount.',
    },
  ];
  return repeatItems(templates, count);
}

function buildReadingPayload(cefr, subMode, topic, count) {
  if (subMode === 'Vocabulary') {
    return {
      title: `${cefr} Vocabulary Practice: ${topic}`,
      passage:
        `[${cefr} Vocabulary - ${topic}] The neighborhood learning center provides accessible resources for learners. ` +
        'Students frequently collaborate on projects, expand their vocabulary through context, and borrow graded books to reinforce daily reading habits.',
      questions: repeatItems(
        [
          {
            type: 'Mcq',
            prompt: "Which word best means 'work together with others' in the passage?",
            options: ['collaborate', 'postpone', 'ignore'],
            acceptedAnswers: ['collaborate'],
            correctAnswer: 'collaborate',
            explanation: "'Collaborate' means to work jointly with others on an activity or project.",
          },
          {
            type: 'Mcq',
            prompt: 'Students borrow graded books to ___ their daily reading habits.',
            options: ['reinforce', 'abandon', 'interrupt'],
            acceptedAnswers: ['reinforce'],
            correctAnswer: 'reinforce',
            explanation: "'Reinforce' means to strengthen an existing habit or skill.",
          },
          {
            type: 'OpenCloze',
            prompt: 'The learning center provides accessible ___ for learners.',
            options: [],
            acceptedAnswers: ['resources'],
            correctAnswer: 'resources',
            explanation: "The first sentence refers to 'accessible resources'.",
          },
        ],
        count
      ),
    };
  }

  if (subMode === 'SentenceStructure') {
    return {
      title: `${cefr} Sentence Structure Practice: ${topic}`,
      passage:
        `[${cefr} Sentence Structure - ${topic}] Although the community library is small, it offers quiet rooms where students can focus. ` +
        'If learners practice consistently every morning, they notice steady progress within a few weeks.',
      questions: repeatItems(
        [
          {
            type: 'OpenCloze',
            prompt: '___ the community library is small, it offers quiet rooms for study.',
            options: [],
            acceptedAnswers: ['Although', 'although'],
            correctAnswer: 'Although',
            explanation: "'Although' introduces a contrasting subordinate clause.",
          },
          {
            type: 'Mcq',
            prompt: "Choose the grammatically correct clause: 'If learners practice consistently, they ___ steady progress.'",
            options: ['notice', 'noticing', 'to notice'],
            acceptedAnswers: ['notice'],
            correctAnswer: 'notice',
            explanation: "A zero/first conditional main clause requires the finite verb 'notice'.",
          },
          {
            type: 'OpenCloze',
            prompt: 'It offers quiet rooms ___ students can focus on their assignments.',
            options: [],
            acceptedAnswers: ['where'],
            correctAnswer: 'where',
            explanation: "The relative adverb 'where' refers to a place ('quiet rooms').",
          },
        ],
        count
      ),
    };
  }

  return {
    title: `${cefr} Community Learning Center`,
    passage:
      'The neighborhood learning center opens every weekday at eight in the morning. ' +
      'Students can borrow graded English books, join conversation clubs, and use quiet study rooms. ' +
      'On Saturday mornings, volunteers organize free workshops on everyday communication.',
    questions: repeatItems(
      [
        {
          type: 'Mcq',
          prompt: 'What time does the learning center open on weekdays?',
          options: ['8:00 AM', '9:00 AM', '10:00 AM'],
          acceptedAnswers: ['8:00 AM'],
          correctAnswer: '8:00 AM',
          explanation: 'The passage states it opens every weekday at eight in the morning.',
        },
        {
          type: 'OpenCloze',
          prompt: 'On Saturday mornings, volunteers organize free ___ on everyday communication.',
          options: [],
          acceptedAnswers: ['workshops'],
          correctAnswer: 'workshops',
          explanation: 'The final sentence mentions free workshops on everyday communication.',
        },
        {
          type: 'Mcq',
          prompt: 'Which activity is available to students at the center?',
          options: ['Joining conversation clubs', 'Buying concert tickets', 'Renting bicycles'],
          acceptedAnswers: ['Joining conversation clubs'],
          correctAnswer: 'Joining conversation clubs',
          explanation: 'Students can borrow books, join conversation clubs, and use study rooms.',
        },
      ],
      count
    ),
  };
}

function buildChatPayload(promptText) {
  const lower = promptText.toLowerCase();
  const cefr = detectCefr(promptText);
  const topic = detectTopic(promptText);

  // Check explicit prompt markers before generic skill substrings ('listening', 'reading')
  if (lower.includes('speaking_dialogue_final')) {
    const turnsCompleted = detectInt(promptText, /turns_completed\s*[:=]\s*(\d+)/i, 1, 6, 1);
    const perTurnTips = Array.from({ length: turnsCompleted }, (_, idx) => ({
      turnIndex: idx + 1,
      tip:
        idx === 0
          ? 'Expand your initial answer with a brief supporting example.'
          : `In turn ${idx + 1}, connect your idea with a clear transition phrase.`,
    }));
    return {
      scores: {
        interactiveCommunication: 4.0,
        grammarAndVocabulary: 4.0,
        pronunciation: 3.5,
        coherence: 4.0,
        globalAchievement: 4.0,
      },
      estimatedCefr: cefr,
      overallFeedback: `Good ${cefr} interactive communication on ${topic} throughout the dialogue with clear responses.`,
      perTurnTips,
      improvementChecklist: [
        'Use varied linking phrases to connect ideas.',
        'Maintain consistent verb tense when describing past events.',
      ],
    };
  }

  if (lower.includes('speaking_dialogue_start')) {
    const startQuestions = {
      A1: `Hello! Let's talk about ${topic}. What do you like to do in your free time?`,
      A2: `Hi there! Today we are discussing ${topic}. Can you tell me about a recent experience with it?`,
      B1: `Welcome! Let's explore ${topic}. What do you enjoy most about this topic, and why?`,
      B2: `Good to speak with you. Regarding ${topic}, what key benefits and challenges do you notice today?`,
      C1: `Let's examine ${topic} in depth. How have shifting social or technological trends shaped perspectives here?`,
    };
    return {
      examinerQuestion: startQuestions[cefr] || startQuestions.A2,
    };
  }

  if (lower.includes('speaking_dialogue_turn')) {
    const nextTurn = detectInt(promptText, /next_turn\s*[:=]\s*(\d+)/i, 2, 6, 2);
    return {
      briefAcknowledgment: 'Thank you, that is a helpful detail.',
      nextQuestion: `For question ${nextTurn}, can you tell me more about how you practice ${topic} at level ${cefr}?`,
    };
  }

  if (lower.includes('speaking_monologue')) {
    return {
      scores: {
        grammarAndVocabulary: 4.0,
        pronunciation: 4.0,
        discourseCoherence: 3.5,
        taskCompletion: 4.5,
        overallBand: 4.0,
      },
      estimatedCefr: cefr,
      feedback: `Your ${cefr} monologue addressed the prompt clearly and stayed on topic.`,
      improvementNotes: [
        'Add more topic-specific collocations.',
        'Use clear signposting between your main points.',
      ],
    };
  }

  if (lower.includes('writing_eval')) {
    return {
      scores: {
        content: 4,
        communicativeAchievement: 4,
        organisation: 4,
        language: 4,
        total: 16,
      },
      overallFeedback: `Well-structured ${cefr} response covering the required points clearly.`,
      corrections: [
        {
          original: 'I am very interesting in this topic',
          suggestion: 'I am very interested in this topic',
          reason: "Use '-ed' adjective 'interested' to describe a person's feeling.",
        },
      ],
      improvementTips: [
        'Use paragraph breaks to separate your main ideas.',
        'Include one specific example to strengthen your argument.',
      ],
    };
  }

  if (lower.includes('writing_prompt')) {
    const requestedTaskType = detectTaskType(promptText);
    const targetsByCefr = {
      A1: { defaultType: 'GuidedEmail', minWords: 15, maxWords: 40 },
      A2: {
        defaultType: 'Email',
        minWords: requestedTaskType && requestedTaskType.toLowerCase() === 'story' ? 35 : 25,
        maxWords: requestedTaskType && requestedTaskType.toLowerCase() === 'story' ? 80 : 60,
      },
      B1: { defaultType: 'Article', minWords: 80, maxWords: 140 },
      B2: { defaultType: 'Essay', minWords: 140, maxWords: 240 },
      C1: { defaultType: 'Essay', minWords: 220, maxWords: 320 },
    };
    const cfg = targetsByCefr[cefr] || targetsByCefr.A2;
    const taskType = requestedTaskType || cfg.defaultType;

    return {
      taskType,
      promptText: `Write a ${cefr} ${taskType} about ${topic}, describing a recent experience and what you learned.`,
      minWords: cfg.minWords,
      maxWords: cfg.maxWords,
      checklistHints: [
        'Address every part of the prompt.',
        `Aim for ${cfg.minWords}-${cfg.maxWords} words appropriate for ${cefr}.`,
        'Check verb tenses and punctuation before submitting.',
      ],
    };
  }

  if (lower.includes('reading_review')) {
    return {
      overallFeedback: `Solid ${cefr} reading performance. Review the highlighted explanations below.`,
      perQuestionFeedback: [],
    };
  }

  if (lower.includes('syllabus_outline')) {
    const count = detectInt(promptText, /questionCount\s*[:=]\s*(\d+)/i, 1, 20, 3);
    const templates = [
      {
        skill: 'Reading',
        type: 'Mcq',
        prompt: `[${cefr}] Based on '${topic}', which phrase best completes a polite request?`,
        passage: `[${cefr} Outline Study - ${topic}] Effective communication requires choosing polite and contextually accurate expressions.`,
        audioScript: null,
        options: ['Could you please send the schedule?', 'Send schedule now.', 'Why you no send?'],
        correctAnswer: 'Could you please send the schedule?',
        explanation: "'Could you please...' is a polite modal request.",
      },
      {
        skill: 'Reading',
        type: 'OpenCloze',
        prompt: `[${cefr}] Complete the sentence about '${topic}': We look forward ___ collaborating with your team.`,
        passage: `[${cefr} Outline Study - ${topic}] Notice fixed prepositions following common workplace verbs and phrases.`,
        audioScript: null,
        options: [],
        correctAnswer: 'to',
        explanation: "'Look forward to' uses the preposition 'to'.",
      },
      {
        skill: 'Listening',
        type: 'Mcq',
        prompt: `[${cefr}] According to the briefing on '${topic}', what is the main recommendation?`,
        passage: null,
        audioScript: `Briefing on ${topic}: Team members should review shared milestones every Monday morning to stay aligned.`,
        options: ['Review shared milestones every Monday', 'Cancel weekly team meetings', 'Avoid written updates'],
        correctAnswer: 'Review shared milestones every Monday',
        explanation: 'The speaker recommends reviewing shared milestones every Monday morning.',
      },
      {
        skill: 'Writing',
        type: 'WritingPrompt',
        prompt: `[${cefr}] Write a short structured response about '${topic}' explaining two key benefits.`,
        passage: null,
        audioScript: null,
        options: [],
        correctAnswer: '',
        explanation: 'Assessed on content, organization, and language accuracy.',
      },
      {
        skill: 'Speaking',
        type: 'SpeakingPrompt',
        prompt: `[${cefr}] Describe your perspective on '${topic}' and give one practical example.`,
        passage: null,
        audioScript: null,
        options: [],
        correctAnswer: '',
        explanation: 'Assessed on fluency, vocabulary, and coherence.',
      },
    ];
    return {
      questions: repeatItems(templates, count),
    };
  }

  if (lower.includes('listening')) {
    const count = detectInt(promptText, /questionCount\s*[:=]\s*(\d+)/i, 1, 25, 2);
    return {
      title: `${cefr} Everyday Listening Practice`,
      transcript:
        'Speaker A: Good morning! Are you taking the nine o clock train to the city center? ' +
        'Speaker B: Yes, I have a meeting near the central library at ten, and afterwards I will visit the new bookshop. ' +
        'Speaker A: Great, let us buy tickets at the machine before platform two gets busy. Remember to bring your student card for the discount.',
      questions: buildListeningQuestions(cefr, count),
    };
  }

  if (lower.includes('reading')) {
    const subMode = detectReadingSubMode(promptText);
    const count = detectInt(promptText, /questionCount\s*[:=]\s*(\d+)/i, 1, 30, 2);
    return buildReadingPayload(cefr, subMode, topic, count);
  }

  return {
    ok: true,
    status: 'connected',
    cefr,
    message: 'Mock AI chat completion succeeded.',
  };
}

function extractMultipartFileBytes(buffer, contentTypeHeader) {
  const match = contentTypeHeader.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) {
    return null;
  }
  const boundary = match[1] || match[2];
  const boundaryBytes = Buffer.from(`--${boundary}`);
  const headerSeparator = Buffer.from('\r\n\r\n');

  let pos = buffer.indexOf(boundaryBytes);
  while (pos !== -1) {
    const partStart = pos + boundaryBytes.length;
    if (buffer.slice(partStart, partStart + 2).equals(Buffer.from('--'))) {
      break;
    }
    const nextPos = buffer.indexOf(boundaryBytes, partStart);
    if (nextPos === -1) {
      break;
    }

    const part = buffer.slice(partStart, nextPos);
    const sepIdx = part.indexOf(headerSeparator);
    if (sepIdx !== -1) {
      const headersText = part.slice(0, sepIdx).toString('utf8');
      if (/name=["']?file["']?/i.test(headersText)) {
        // Trim leading \r\n (already past sepIdx+4) and trailing \r\n before next boundary
        let body = part.slice(sepIdx + headerSeparator.length);
        if (body.length >= 2 && body[body.length - 2] === 13 && body[body.length - 1] === 10) {
          body = body.slice(0, body.length - 2);
        }
        return body;
      }
    }
    pos = nextPos;
  }
  return null;
}

function generateSineWaveWavBuffer({ sampleRate = 16000, durationSeconds = 1, frequencyHz = 440 } = {}) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = sampleRate * durationSeconds;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF chunk descriptor
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');

  // fmt sub-chunk
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  buffer.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);

  // data sub-chunk
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  const amplitude = 0.25 * 32767;
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(amplitude * Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate));
    buffer.writeInt16LE(sample, 44 + i * 2);
  }

  return buffer;
}

function normalizePath(urlString) {
  const path = (urlString || '/').split('?')[0];
  return path.replace(/\/+$/, '') || '/';
}

const server = http.createServer(async (req, res) => {
  const reqPath = normalizePath(req.url);
  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET' && reqPath === '/health') {
      return sendJson(res, 200, { status: 'ok', service: 'mock-ai' });
    }

    const mockFail = String(req.headers['x-mock-fail'] || '').toLowerCase() === 'true';
    if (mockFail) {
      return sendJson(res, 503, {
        error: {
          message: 'Mock AI simulated upstream 503 failure.',
          type: 'upstream_error',
          code: 'mock_fail',
        },
      });
    }

    if (method === 'POST' && (reqPath === '/v1/chat/completions' || reqPath === '/chat/completions')) {
      const raw = await readRawBody(req);
      let body;
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: { message: 'Invalid JSON request body.' } });
      }

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages
        .map((m) => (typeof m?.content === 'string' ? m.content : ''))
        .join('\n');

      const jsonPayload = buildChatPayload(promptText);
      const model = typeof body.model === 'string' && body.model.trim() ? body.model : 'gpt-4o-mini';

      return sendJson(res, 200, {
        id: 'chatcmpl-mock-001',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: JSON.stringify(jsonPayload),
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 48,
          completion_tokens: 112,
          total_tokens: 160,
        },
      });
    }

    if (method === 'POST' && (reqPath === '/v1/audio/transcriptions' || reqPath === '/audio/transcriptions')) {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        return sendJson(res, 400, {
          error: { message: 'Expected multipart/form-data request for transcription.' },
        });
      }

      const raw = await readRawBody(req);
      const fileBytes = extractMultipartFileBytes(raw, contentType);
      if (!fileBytes || fileBytes.length === 0) {
        return sendJson(res, 400, {
          error: { message: "Multipart 'file' field is missing or empty." },
        });
      }

      return sendJson(res, 200, {
        text: 'Hello, I enjoy practicing English speaking and listening every day.',
      });
    }

    if (method === 'POST' && (reqPath === '/v1/audio/speech' || reqPath === '/audio/speech')) {
      const raw = await readRawBody(req);
      let body;
      try {
        body = JSON.parse(raw.toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: { message: 'Invalid JSON request body.' } });
      }

      if (typeof body.input !== 'string' || body.input.trim().length === 0) {
        return sendJson(res, 400, {
          error: { message: "'input' must be a non-empty string." },
        });
      }

      const wav = generateSineWaveWavBuffer();
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': wav.length,
      });
      return res.end(wav);
    }

    return sendJson(res, 404, {
      error: { message: `Route ${method} ${reqPath} not found on mock-ai.` },
    });
  } catch (err) {
    const status = err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    return sendJson(res, status, {
      error: { message: err instanceof Error ? err.message : 'Internal server error' },
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`mock-ai listening on http://${HOST}:${PORT}`);
});
