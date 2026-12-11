import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { CurriculumPage } from '../features/curriculum/CurriculumPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function LocationSearchObserver() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderCurriculum(initialEntry = '/curriculum') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationSearchObserver />
        <Routes>
          <Route path="/curriculum" element={<CurriculumPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('CurriculumPage', () => {
  it('syncs CEFR tabs, StartUp level filter, and search query to URL and renders topic cards', async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    const sampleTopic = {
      id: '33333333-3333-3333-3333-333333333333',
      cefrLevel: 'A2',
      startupLevel: 2,
      unitNumber: 8,
      slug: 'l2-u08-how-was-your-vacation',
      title: 'How was your vacation?',
      description: 'Talk about past travel experiences and holiday activities.',
      grammarFocus: ['Simple past regular verbs', 'Simple past irregular verbs'],
      vocabularyFocus: ['Travel', 'Holiday activities'],
      gseRange: '36-42',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('search=vacation')) {
        return jsonResponse({ topics: [sampleTopic] });
      }
      return jsonResponse({ topics: [sampleTopic] });
    });

    renderCurriculum();

    expect(await screen.findByText('How was your vacation?')).toBeInTheDocument();
    expect(screen.getByText('StartUp 2 · Unit 8')).toBeInTheDocument();
    expect(screen.getByText('GSE 36-42')).toBeInTheDocument();
    expect(screen.getByText('Simple past regular verbs')).toBeInTheDocument();
    expect(screen.getByText('Travel')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Listening' })).toHaveAttribute(
      'href',
      '/practice/listening?topicId=33333333-3333-3333-3333-333333333333&cefr=A2'
    );
    expect(screen.getByRole('link', { name: 'Timed Exam' })).toHaveAttribute(
      'href',
      '/exams?topicId=33333333-3333-3333-3333-333333333333&cefr=A2'
    );

    await user.click(screen.getByRole('tab', { name: 'A2' }));
    await user.selectOptions(screen.getByLabelText('StartUp Level'), '2');
    await user.type(screen.getByLabelText('Search topics'), 'vacation');

    await waitFor(() => {
      expect(screen.getByTestId('location-search').textContent).toBe(
        '?cefr=A2&startupLevel=2&search=vacation'
      );
    });

    await waitFor(() => {
      expect(
        requestedUrls.some(
          (url) =>
            url === '/api/curriculum/topics?cefr=A2&startupLevel=2&search=vacation'
        )
      ).toBe(true);
    });
  });
});
