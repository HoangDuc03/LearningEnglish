import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VocabularyPage } from '../features/vocabulary/VocabularyPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderVocabulary() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/vocabulary']}>
        <VocabularyPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('VocabularyPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('imports a StartUp topic, flips 3D flashcards with arrows, toggles mastery, and runs AI review', async () => {
    const user = userEvent.setup();
    const deckId = '11111111-1111-1111-1111-111111111111';
    const topicId = '22222222-2222-2222-2222-222222222222';
    const card1Id = '33333333-3333-3333-3333-333333333333';
    const card2Id = '44444444-4444-4444-4444-444444444444';

    let imported = false;
    let card1Mastered = false;

    const makeDeck = () => ({
      id: deckId,
      curriculumTopicId: topicId,
      title: 'L1.U01: How is it going?',
      description: 'Greetings and introductions',
      cefrLevel: 'A1',
      startupLevel: 1,
      unitNumber: 1,
      isCustom: false,
      totalCards: 2,
      masteredCards: card1Mastered ? 1 : 0,
      masteryPercent: card1Mastered ? 50 : 0,
      createdAtUtc: '2026-12-07T00:00:00Z',
      updatedAtUtc: '2026-12-07T00:00:00Z',
      cards: [
        {
          id: card1Id,
          deckId,
          word: 'schedule',
          partOfSpeech: 'noun',
          ipa: '/ˈskedʒ.uːl/',
          englishMeaning: 'A plan of times when activities happen.',
          vietnameseMeaning: 'Lịch trình',
          exampleSentence: 'Check your schedule.',
          isMastered: card1Mastered,
          reviewCount: 0,
          correctCount: 0,
          lastReviewedAtUtc: null,
          createdAtUtc: '2026-12-07T00:00:00Z',
        },
        {
          id: card2Id,
          deckId,
          word: 'colleague',
          partOfSpeech: 'noun',
          ipa: '/ˈkɒl.iːɡ/',
          englishMeaning: 'A person you work with.',
          vietnameseMeaning: 'Đồng nghiệp',
          exampleSentence: 'My colleague is friendly.',
          isMastered: false,
          reviewCount: 0,
          correctCount: 0,
          lastReviewedAtUtc: null,
          createdAtUtc: '2026-12-07T00:00:00Z',
        },
      ],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/curriculum/topics') && method === 'GET') {
        return jsonResponse({
          topics: [
            {
              id: topicId,
              cefrLevel: 'A1',
              startupLevel: 1,
              unitNumber: 1,
              slug: 'startup-1-u01',
              title: 'L1.U01: How is it going?',
              description: 'Greetings and introductions',
              grammarFocus: ['be'],
              vocabularyFocus: ['Meet & greet', 'Occupations'],
              gseRange: '22-33',
            },
          ],
        });
      }

      if (url === '/api/vocabulary/decks' && method === 'GET') {
        return jsonResponse({ decks: imported ? [makeDeck()] : [] });
      }

      if (url === '/api/vocabulary/decks/import-topic' && method === 'POST') {
        imported = true;
        return jsonResponse(makeDeck());
      }

      if (url === `/api/vocabulary/decks/${deckId}` && method === 'GET') {
        return jsonResponse(makeDeck());
      }

      if (url === `/api/vocabulary/cards/${card1Id}/mastery` && method === 'PATCH') {
        card1Mastered = true;
        return jsonResponse(makeDeck().cards[0]);
      }

      if (url === '/api/vocabulary/review/generate' && method === 'POST') {
        return jsonResponse({
          cefrLevel: 'A1',
          answerMode: 'Both',
          exerciseType: 'Both',
          questions: [
            {
              questionId: '55555555-5555-5555-5555-555555555555',
              cardId: card1Id,
              deckTitle: 'L1.U01: How is it going?',
              word: 'schedule',
              exerciseType: 'EnglishMeaning',
              answerMode: 'Mcq',
              prompt: 'A plan of times when activities happen.',
              contextSentence: null,
              options: ['schedule', 'colleague', 'routine', 'journey'],
              correctAnswer: 'schedule',
              explanation: 'schedule means a plan of times.',
            },
          ],
        });
      }

      if (url === '/api/vocabulary/review/submit' && method === 'POST') {
        return jsonResponse({
          correctCount: 1,
          totalQuestions: 1,
          scorePercent: 100,
          results: [
            {
              questionId: '55555555-5555-5555-5555-555555555555',
              cardId: card1Id,
              userAnswer: 'schedule',
              correctAnswer: 'schedule',
              isCorrect: true,
              explanation: 'schedule means a plan of times.',
            },
          ],
        });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderVocabulary();

    // 1. Import StartUp topic into vocabulary library
    const importBtn = await screen.findByRole('button', { name: /Học \(Thêm vào kho\)/i });
    await user.click(importBtn);

    // 2. Flashcard view opens automatically with centered flip card + left/right circular arrows
    expect(await screen.findByText('Thẻ 1 / 2')).toBeInTheDocument();
    const flipCard = screen.getByRole('button', { name: /Flip flashcard/i });
    expect(flipCard).toHaveAttribute('aria-pressed', 'false');
    await user.click(flipCard);
    expect(flipCard).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('/ˈskedʒ.uːl/')).toBeInTheDocument();
    expect(screen.getByText(/Lịch trình/)).toBeInTheDocument();

    // Toggle mastery
    await user.click(screen.getByRole('button', { name: 'Đã nhớ' }));

    // Navigate next flashcard using circular right arrow
    await user.click(screen.getByRole('button', { name: 'Next flashcard' }));
    expect(await screen.findByText('Thẻ 2 / 2')).toBeInTheDocument();

    // 3. Switch to AI Review tab, generate quiz, answer MCQ, and submit
    await user.click(screen.getByRole('tab', { name: /Ôn tập \(AI\)/i }));
    await user.click(await screen.findByRole('button', { name: /Tạo bài ôn tập bằng AI/i }));
    await user.click(await screen.findByRole('button', { name: 'schedule' }));
    await user.click(screen.getByRole('button', { name: /Nộp bài & Chấm điểm/i }));

    expect(await screen.findByText(/Chính xác!/i)).toBeInTheDocument();
    expect(screen.getByText(/100%/)).toBeInTheDocument();
  });
});
