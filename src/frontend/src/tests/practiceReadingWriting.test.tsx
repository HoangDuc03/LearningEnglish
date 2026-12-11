import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AuthProvider } from '../features/auth';
import { PracticePage } from '../features/practice';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function renderRoute(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <Routes>
            <Route path="/practice/reading" element={<PracticePage initialSkill="Reading" />} />
            <Route path="/practice/writing" element={<PracticePage initialSkill="Writing" />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Reading (#12) & Writing (#13) Practice Workspaces', () => {
  it('supports Reading Comprehension, Vocabulary, and SentenceStructure with per-question and overall feedback', async () => {
    const user = userEvent.setup();
    setToken('reading-jwt');

    const requestedSubModes: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'u1',
          email: 'a@b.com',
          displayName: 'Alex',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/reading/generate') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { subMode: string };
        requestedSubModes.push(body.subMode);
        return jsonResponse({
          sessionId: `read-${body.subMode}`,
          title: `${body.subMode} Drill`,
          subMode: body.subMode,
          passage: `Passage content for ${body.subMode} practice.`,
          questions: [
            {
              id: 'rq-1',
              skill: 'Reading',
              questionType: body.subMode === 'SentenceStructure' ? 'OpenCloze' : 'Mcq',
              prompt:
                body.subMode === 'SentenceStructure'
                  ? 'Complete: She has lived here ____ 2020.'
                  : 'Choose the best answer.',
              ...(body.subMode === 'SentenceStructure'
                ? {}
                : { options: ['Option A', 'Option B'] }),
            },
          ],
        });
      }
      if (url.startsWith('/api/practice/reading/') && url.endsWith('/submit')) {
        return jsonResponse({
          score: 1,
          maxScore: 1,
          perQuestionFeedback: [
            {
              questionId: 'rq-1',
              userAnswer: 'since',
              correctAnswer: 'since',
              isCorrect: true,
              feedback: 'Use "since" with a specific point in time.',
            },
          ],
          overallFeedback: 'Strong reading accuracy overall.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderRoute('/practice/reading?cefr=B1');

    await user.click(await screen.findByRole('button', { name: /Generate Reading/i }));
    expect(await screen.findByText('Passage content for Comprehension practice.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Vocabulary' }));
    await user.click(screen.getByRole('button', { name: /Generate Reading/i }));
    expect(await screen.findByText('Passage content for Vocabulary practice.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Sentence Structure/i }));
    await user.click(screen.getByRole('button', { name: /Generate Reading/i }));
    expect(
      await screen.findByText('Passage content for SentenceStructure practice.')
    ).toBeInTheDocument();

    expect(requestedSubModes).toEqual(['Comprehension', 'Vocabulary', 'SentenceStructure']);

    await user.type(screen.getByLabelText(/Answer for Question 1/i), 'since');
    await user.click(screen.getByRole('button', { name: /Submit Answers/i }));

    expect(await screen.findByText(/Score: 1 \/ 1/i)).toBeInTheDocument();
    expect(screen.getByText('Strong reading accuracy overall.')).toBeInTheDocument();
    expect(screen.getByText('Use "since" with a specific point in time.')).toBeInTheDocument();
  });

  it('validates empty writing submit, warns softly below minWords while permitting >=1 char submit, preserves draft on 502, and renders British organisation rubric', async () => {
    const user = userEvent.setup();
    setToken('writing-jwt');

    let shouldFailSubmit = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'u1',
          email: 'a@b.com',
          displayName: 'Alex',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/writing/prompt') {
        return jsonResponse({
          sessionId: 'write-sess-1',
          promptText: 'Write an email inviting your friend to a weekend picnic.',
          taskType: 'GuidedEmail',
          minWords: 25,
          maxWords: 60,
          checklistHints: ['Say when the picnic is', 'Say what food to bring'],
        });
      }
      if (url === '/api/practice/writing/write-sess-1/submit') {
        if (shouldFailSubmit) {
          shouldFailSubmit = false;
          return jsonResponse(
            {
              title: 'AI Upstream Error',
              status: 502,
              detail: 'Writing evaluator unavailable.',
            },
            502,
            'application/problem+json'
          );
        }
        return jsonResponse({
          wordCount: 5,
          scores: {
            content: 3,
            communicativeAchievement: 4,
            organisation: 3,
            language: 4,
            total: 14,
          },
          overallFeedback: 'Clear message, though a bit short.',
          corrections: [
            {
              original: 'bring snack',
              suggestion: 'bring some snacks',
              reason: 'Use plural countable noun after "some".',
            },
          ],
          improvementTips: ['Include the meeting time and place.'],
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderRoute('/practice/writing?cefr=A2');

    await user.selectOptions(await screen.findByLabelText(/Task Type/i), 'GuidedEmail');
    await user.click(screen.getByRole('button', { name: /Generate Prompt/i }));

    expect(
      await screen.findByText('Write an email inviting your friend to a weekend picnic.')
    ).toBeInTheDocument();
    expect(screen.getByText(/Target: 25–60 words/i)).toBeInTheDocument();
    expect(screen.getByText('Say when the picnic is')).toBeInTheDocument();

    const editor = screen.getByLabelText(/Your Essay Response/i);

    // Block empty/whitespace-only submit
    await user.type(editor, '   ');
    await user.click(screen.getByRole('button', { name: /Submit Essay/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Essay text is required/i);

    // Short essay (>=1 char, < minWords) shows soft non-blocking warning and allows submit
    await user.clear(editor);
    await user.type(editor, 'Hi Sam, please bring snack.');
    expect(screen.getByText('5 words')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/below the recommended minimum of 25/i);

    // First submit returns 502 -> ProblemAlert shown and draft preserved
    await user.click(screen.getByRole('button', { name: /Submit Essay/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/AI Upstream Error/i);
    expect(editor).toHaveValue('Hi Sam, please bring snack.');

    // Second submit succeeds -> renders 4-subscale rubric including British "Organisation"
    await user.click(screen.getByRole('button', { name: /Submit Essay/i }));
    expect(await screen.findByText('Total: 14 / 20')).toBeInTheDocument();
    expect(screen.getByText('Organisation')).toBeInTheDocument();
    expect(screen.getByText('Clear message, though a bit short.')).toBeInTheDocument();
    expect(screen.getByText('bring some snacks')).toBeInTheDocument();
    expect(screen.getByText('Include the meeting time and place.')).toBeInTheDocument();
  });
});
