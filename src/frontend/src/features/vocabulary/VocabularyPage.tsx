import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toProblem } from '../../api/client';
import { curriculumApi } from '../../api/curriculumApi';
import { queryKeys } from '../../api/queryKeys';
import { vocabularyApi } from '../../api/vocabularyApi';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import { playCompletionSound } from '../../utils/notificationSound';
import { useOptionalAuth } from '../auth';
import { FlashcardStudyPanel } from './FlashcardStudyPanel';
import { VocabularyReviewPanel } from './VocabularyReviewPanel';

type VocabTab = 'library' | 'flashcards' | 'review';

export function VocabularyPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const authCtx = useOptionalAuth();
  const userId = authCtx ? (authCtx.user?.id ?? 'anon') : 'anon';
  const queryEnabled = authCtx ? Boolean(authCtx.user?.id) : true;

  const [activeTab, setActiveTab] = useState<VocabTab>('library');
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);
  const [managingDeckId, setManagingDeckId] = useState<string | null>(null);
  const [startupFilter, setStartupFilter] = useState<number>(1);
  const [startupSearch, setStartupSearch] = useState('');
  const [startupWordCount, setStartupWordCount] = useState<number>(12);
  const [generateMoreCount, setGenerateMoreCount] = useState<number>(8);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  // Custom deck form
  const [customTitle, setCustomTitle] = useState('');
  const [customDescription, setCustomDescription] = useState('');
  const [customCefr, setCustomCefr] = useState<CefrLevel>('B1');
  const [customGenerateWithAi, setCustomGenerateWithAi] = useState(true);
  const [customWordCount, setCustomWordCount] = useState<number>(10);
  const [customSeedWords, setCustomSeedWords] = useState('');

  // Add card form (Word + Vietnamese meaning -> AI auto-enriches missing fields)
  const [cardWord, setCardWord] = useState('');
  const [cardViMeaning, setCardViMeaning] = useState('');
  const [cardEnMeaning, setCardEnMeaning] = useState('');
  const [cardIpa, setCardIpa] = useState('');
  const [cardPos, setCardPos] = useState('');
  const [cardExample, setCardExample] = useState('');

  const decksQuery = useQuery({
    queryKey: queryKeys.vocabulary.decks(userId),
    queryFn: vocabularyApi.listDecks,
    enabled: queryEnabled,
  });

  const topicsQuery = useQuery({
    queryKey: queryKeys.curriculum.topics({}),
    queryFn: () => curriculumApi.getTopics({}),
    enabled: queryEnabled,
  });

  const selectedDeckIdForDetail =
    activeTab === 'flashcards' ? activeDeckId : managingDeckId;

  const deckDetailQuery = useQuery({
    queryKey: queryKeys.vocabulary.deck(selectedDeckIdForDetail ?? '', userId),
    queryFn: () => vocabularyApi.getDeck(selectedDeckIdForDetail!),
    enabled: queryEnabled && Boolean(selectedDeckIdForDetail),
  });

  const decks = decksQuery.data?.decks ?? [];
  const importedTopicIds = useMemo(
    () => new Set(decks.map((d) => d.curriculumTopicId).filter((id): id is string => Boolean(id))),
    [decks]
  );

  const filteredStartupTopics = useMemo(() => {
    const all = topicsQuery.data?.topics ?? [];
    const q = startupSearch.trim().toLowerCase();
    return all.filter((t) => {
      if (startupFilter > 0 && t.startupLevel !== startupFilter) {
        return false;
      }
      if (q.length > 0) {
        return (
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.vocabularyFocus.some((v) => v.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [topicsQuery.data?.topics, startupFilter, startupSearch]);

  const importMutation = useMutation({
    mutationFn: (topicId: string) =>
      vocabularyApi.importCurriculumTopic({
        curriculumTopicId: topicId,
        wordCount: Math.max(4, Math.min(25, startupWordCount || 12)),
      }),
    onSuccess: (deck) => {
      setProblem(null);
      setStatusMessage(`Đã thêm "${deck.title}" (${deck.totalCards} từ) vào kho Vocabulary.`);
      setActiveDeckId(deck.id);
      setActiveTab('flashcards');
      playCompletionSound();
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.deck(deck.id, userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to import StartUp topic')),
  });

  // Handle deep-link from CurriculumPage (?importTopicId=...)
  const autoImportedRef = useRef<string | null>(null);
  useEffect(() => {
    const importTopicId = searchParams.get('importTopicId');
    if (!importTopicId || !queryEnabled || autoImportedRef.current === importTopicId) {
      return;
    }
    autoImportedRef.current = importTopicId;
    importMutation.mutate(importTopicId);
    const next = new URLSearchParams(searchParams);
    next.delete('importTopicId');
    setSearchParams(next, { replace: true });
  }, [searchParams, queryEnabled, importMutation, setSearchParams]);

  const createCustomDeckMutation = useMutation({
    mutationFn: () =>
      vocabularyApi.createCustomDeck({
        title: customTitle.trim(),
        ...(customDescription.trim() ? { description: customDescription.trim() } : {}),
        cefrLevel: customCefr,
        generateWithAi: customGenerateWithAi,
        ...(customSeedWords.trim() ? { seedWords: customSeedWords.trim() } : {}),
        wordCount: Math.max(4, Math.min(25, customWordCount || 10)),
      }),
    onSuccess: (deck) => {
      setProblem(null);
      setStatusMessage(`Đã tạo chủ đề riêng "${deck.title}" (${deck.totalCards} từ).`);
      setCustomTitle('');
      setCustomDescription('');
      setCustomSeedWords('');
      setManagingDeckId(deck.id);
      setActiveDeckId(deck.id);
      if (deck.totalCards > 0) {
        playCompletionSound();
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.deck(deck.id, userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to create custom vocabulary topic')),
  });

  const deleteDeckMutation = useMutation({
    mutationFn: (deckId: string) => vocabularyApi.deleteDeck(deckId),
    onSuccess: (_, deckId) => {
      setProblem(null);
      setStatusMessage('Đã loại bỏ chủ đề khỏi kho Vocabulary.');
      if (activeDeckId === deckId) setActiveDeckId(null);
      if (managingDeckId === deckId) setManagingDeckId(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to remove topic from vocabulary library')),
  });

  const addCardMutation = useMutation({
    mutationFn: (deckId: string) =>
      vocabularyApi.addCard(deckId, {
        word: cardWord.trim(),
        ...(cardViMeaning.trim() ? { vietnameseMeaning: cardViMeaning.trim() } : {}),
        ...(cardEnMeaning.trim() ? { englishMeaning: cardEnMeaning.trim() } : {}),
        ...(cardIpa.trim() ? { ipa: cardIpa.trim() } : {}),
        ...(cardPos.trim() ? { partOfSpeech: cardPos.trim() } : {}),
        ...(cardExample.trim() ? { exampleSentence: cardExample.trim() } : {}),
        autoEnrich: true,
      }),
    onSuccess: (card) => {
      setProblem(null);
      setStatusMessage(`Đã thêm từ "${card.word}" (IPA: ${card.ipa}).`);
      setCardWord('');
      setCardViMeaning('');
      setCardEnMeaning('');
      setCardIpa('');
      setCardPos('');
      setCardExample('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      if (managingDeckId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.vocabulary.deck(managingDeckId, userId),
        });
      }
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to add vocabulary card')),
  });

  const deleteCardMutation = useMutation({
    mutationFn: (cardId: string) => vocabularyApi.deleteCard(cardId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      if (managingDeckId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.vocabulary.deck(managingDeckId, userId),
        });
      }
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to delete card')),
  });

  const generateMoreMutation = useMutation({
    mutationFn: (deckId: string) =>
      vocabularyApi.generateMoreCards(deckId, {
        wordCount: Math.max(1, Math.min(20, generateMoreCount || 8)),
      }),
    onSuccess: (deck) => {
      setStatusMessage(`Đã sinh thêm từ cho "${deck.title}" (tổng ${deck.totalCards} từ).`);
      playCompletionSound();
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.deck(deck.id, userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to generate additional words')),
  });

  const handleCreateCustomDeck = (e: FormEvent) => {
    e.preventDefault();
    if (!customTitle.trim()) return;
    createCustomDeckMutation.mutate();
  };

  const handleAddCard = (e: FormEvent) => {
    e.preventDefault();
    if (!managingDeckId || !cardWord.trim()) return;
    addCardMutation.mutate(managingDeckId);
  };

  return (
    <section className="form-stack" aria-labelledby="vocabulary-heading">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h1 id="vocabulary-heading" style={{ margin: 0 }}>
            Vocabulary Studio
          </h1>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            Học từ vựng từ StartUp 1→8 hoặc tự tạo chủ đề riêng, lật Flashcard 3D và ôn tập tự động với AI.
          </p>
        </div>

        <div role="tablist" aria-label="Vocabulary Sections" className="tab-row">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'library'}
            className={activeTab === 'library' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setActiveTab('library')}
          >
            Kho từ vựng ({decks.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'flashcards'}
            className={activeTab === 'flashcards' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => {
              if (!activeDeckId && decks.length > 0) {
                setActiveDeckId(decks[0]!.id);
              }
              setActiveTab('flashcards');
            }}
          >
            Học Flashcard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'review'}
            className={activeTab === 'review' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => setActiveTab('review')}
          >
            Ôn tập (AI)
          </button>
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {statusMessage ? (
        <div role="status" className="alert-success">
          {statusMessage}
        </div>
      ) : null}

      {activeTab === 'library' ? (
        <div className="form-stack">
          {/* Section 1: User's active vocabulary library */}
          <div className="card form-stack">
            <h2 style={{ margin: 0 }}>Kho Vocabulary đang học ({decks.length})</h2>
            {decksQuery.isLoading ? (
              <p className="field-hint">Đang tải kho từ vựng...</p>
            ) : decks.length === 0 ? (
              <p className="field-hint">
                Kho của bạn đang trống. Hãy chọn một topic StartUp 1→8 bên dưới và nhấn <strong>Học</strong>, hoặc tạo chủ đề riêng.
              </p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.85rem' }}>
                {decks.map((deck) => (
                  <article key={deck.id} className="card form-stack" style={{ margin: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                      <strong>{deck.title}</strong>
                      <CefrBadge level={deck.cefrLevel} />
                    </div>
                    <span className="field-hint">
                      {deck.isCustom ? 'Chủ đề riêng' : `StartUp ${deck.startupLevel ?? ''} · Unit ${deck.unitNumber ?? ''}`}
                      {' · '}
                      {deck.masteredCards}/{deck.totalCards} từ đã nhớ ({deck.masteryPercent}%)
                    </span>
                    <div className="vocab-progress-track" aria-label="Mastery progress">
                      <div className="vocab-progress-fill" style={{ width: `${deck.masteryPercent}%` }} />
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          setActiveDeckId(deck.id);
                          setActiveTab('flashcards');
                        }}
                      >
                        Học Flashcard
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setManagingDeckId(deck.id)}
                      >
                        Quản lý từ
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={deleteDeckMutation.isPending}
                        onClick={() => deleteDeckMutation.mutate(deck.id)}
                      >
                        Loại bỏ
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Card Manager when a deck is selected */}
          {managingDeckId && deckDetailQuery.data ? (
            <div className="card form-stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h3 style={{ margin: 0 }}>Quản lý từ vựng: {deckDetailQuery.data.title}</h3>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <label htmlFor="vocab-generate-more-count" className="field-hint">
                    Số từ thêm:
                  </label>
                  <input
                    id="vocab-generate-more-count"
                    type="number"
                    min={1}
                    max={20}
                    value={generateMoreCount}
                    onChange={(e) =>
                      setGenerateMoreCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))
                    }
                    style={{ width: '72px' }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={generateMoreMutation.isPending}
                    onClick={() => generateMoreMutation.mutate(managingDeckId)}
                  >
                    {generateMoreMutation.isPending ? 'AI đang sinh thêm...' : '+ Sinh thêm từ bằng AI'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setManagingDeckId(null)}
                  >
                    Đóng
                  </button>
                </div>
              </div>

              <form onSubmit={handleAddCard} className="form-stack" style={{ padding: '0.75rem', border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}>
                <strong>Thêm từ mới (chỉ cần nhập Từ tiếng Anh + Nghĩa tiếng Việt, AI sẽ tự điền IPA, nghĩa Anh & ví dụ)</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem' }}>
                  <div className="form-field">
                    <label htmlFor="vocab-card-word">Từ tiếng Anh *</label>
                    <input
                      id="vocab-card-word"
                      type="text"
                      required
                      placeholder="e.g. commute"
                      value={cardWord}
                      onChange={(e) => setCardWord(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="vocab-card-vi">Nghĩa tiếng Việt</label>
                    <input
                      id="vocab-card-vi"
                      type="text"
                      placeholder="e.g. đi lại hằng ngày"
                      value={cardViMeaning}
                      onChange={(e) => setCardViMeaning(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="vocab-card-ipa">Phiên âm IPA (tùy chọn)</label>
                    <input
                      id="vocab-card-ipa"
                      type="text"
                      placeholder="Bỏ trống để AI tự điền"
                      value={cardIpa}
                      onChange={(e) => setCardIpa(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="vocab-card-pos">Từ loại (tùy chọn)</label>
                    <input
                      id="vocab-card-pos"
                      type="text"
                      placeholder="noun / verb / adj..."
                      value={cardPos}
                      onChange={(e) => setCardPos(e.target.value)}
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
                  <div className="form-field">
                    <label htmlFor="vocab-card-en">Nghĩa tiếng Anh (tùy chọn)</label>
                    <input
                      id="vocab-card-en"
                      type="text"
                      placeholder="Bỏ trống để AI tự điền theo CEFR"
                      value={cardEnMeaning}
                      onChange={(e) => setCardEnMeaning(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="vocab-card-ex">Câu ví dụ (tùy chọn)</label>
                    <input
                      id="vocab-card-ex"
                      type="text"
                      placeholder="Bỏ trống để AI tự tạo ví dụ"
                      value={cardExample}
                      onChange={(e) => setCardExample(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <button type="submit" className="btn btn-primary" disabled={addCardMutation.isPending}>
                    {addCardMutation.isPending ? 'Đang thêm & tự điền AI...' : 'Thêm từ'}
                  </button>
                </div>
              </form>

              <div className="form-stack">
                {deckDetailQuery.data.cards.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.75rem',
                      padding: '0.6rem 0.75rem',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius)',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <strong>{c.word}</strong>{' '}
                      <span className="field-hint">
                        {c.partOfSpeech ? `(${c.partOfSpeech})` : ''} {c.ipa}
                      </span>
                      <div>{c.englishMeaning}</div>
                      <div className="field-hint">{c.vietnameseMeaning}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => deleteCardMutation.mutate(c.id)}
                    >
                      Xóa từ
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Section 2: Create Custom Vocabulary Topic */}
          <form className="card form-stack" onSubmit={handleCreateCustomDeck}>
            <h2 style={{ margin: 0 }}>Tạo chủ đề Vocabulary riêng</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
              <div className="form-field">
                <label htmlFor="custom-deck-title">Tên chủ đề *</label>
                <input
                  id="custom-deck-title"
                  type="text"
                  required
                  placeholder="e.g. IELTS Environment / IT Interview"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="custom-deck-cefr">Trình độ CEFR</label>
                <select
                  id="custom-deck-cefr"
                  value={customCefr}
                  onChange={(e) => setCustomCefr(e.target.value as CefrLevel)}
                >
                  {CEFR_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="custom-deck-desc">Mô tả (tùy chọn)</label>
                <input
                  id="custom-deck-desc"
                  type="text"
                  placeholder="Mô tả ngắn về chủ đề..."
                  value={customDescription}
                  onChange={(e) => setCustomDescription(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="custom-deck-word-count">Số lượng từ AI tìm (4–25)</label>
                <input
                  id="custom-deck-word-count"
                  type="number"
                  min={4}
                  max={25}
                  value={customWordCount}
                  onChange={(e) =>
                    setCustomWordCount(Math.max(4, Math.min(25, Number(e.target.value) || 4)))
                  }
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="custom-deck-seeds">Danh sách từ gợi ý (tùy chọn, ngăn cách bằng dấu phẩy hoặc xuống dòng)</label>
              <textarea
                id="custom-deck-seeds"
                rows={2}
                placeholder="e.g. sustainable, renewable, pollution (hoặc để trống để AI tự chọn từ theo chủ đề)"
                value={customSeedWords}
                onChange={(e) => setCustomSeedWords(e.target.value)}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input
                type="checkbox"
                checked={customGenerateWithAi}
                onChange={(e) => setCustomGenerateWithAi(e.target.checked)}
              />
              AI tự sinh bộ từ vựng ban đầu theo chủ đề & trình độ CEFR
            </label>

            <div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={createCustomDeckMutation.isPending}
              >
                {createCustomDeckMutation.isPending ? 'Đang tạo chủ đề...' : 'Tạo chủ đề riêng'}
              </button>
            </div>
          </form>

          {/* Section 3: Browse & Import StartUp 1 -> 8 Topics */}
          <div className="card form-stack">
            <h2 style={{ margin: 0 }}>Thêm chủ đề từ StartUp 1 → 8</h2>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  className={startupFilter === lvl ? 'btn btn-primary' : 'btn btn-secondary'}
                  onClick={() => setStartupFilter(lvl)}
                >
                  StartUp {lvl}
                </button>
              ))}
              <input
                type="search"
                aria-label="Tìm topic StartUp"
                placeholder="Tìm theo tên unit hoặc từ khóa..."
                value={startupSearch}
                onChange={(e) => setStartupSearch(e.target.value)}
                style={{ minWidth: '220px', flex: 1 }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <label htmlFor="startup-word-count" className="field-hint" style={{ whiteSpace: 'nowrap' }}>
                  Số lượng từ (4–25):
                </label>
                <input
                  id="startup-word-count"
                  type="number"
                  min={4}
                  max={25}
                  value={startupWordCount}
                  onChange={(e) =>
                    setStartupWordCount(Math.max(4, Math.min(25, Number(e.target.value) || 4)))
                  }
                  style={{ width: '76px' }}
                />
              </div>
            </div>

            {topicsQuery.isLoading ? (
              <p className="field-hint">Đang tải danh sách StartUp 1→8...</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.75rem' }}>
                {filteredStartupTopics.map((topic) => {
                  const alreadyInLibrary = importedTopicIds.has(topic.id);
                  const isImportingThis =
                    importMutation.isPending && importMutation.variables === topic.id;
                  return (
                    <article key={topic.id} className="card form-stack" style={{ margin: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                        <strong>{topic.title}</strong>
                        <CefrBadge level={topic.cefrLevel} />
                      </div>
                      <div className="tag-list">
                        {topic.vocabularyFocus.map((vf) => (
                          <span key={vf} className="tag-chip">
                            {vf}
                          </span>
                        ))}
                      </div>
                      <div style={{ marginTop: 'auto' }}>
                        <button
                          type="button"
                          className={alreadyInLibrary ? 'btn btn-secondary' : 'btn btn-primary'}
                          disabled={importMutation.isPending}
                          onClick={() => importMutation.mutate(topic.id)}
                        >
                          {isImportingThis
                            ? 'AI đang tạo từ vựng...'
                            : alreadyInLibrary
                              ? 'Mở trong kho'
                              : 'Học (Thêm vào kho)'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {activeTab === 'flashcards' ? (
        <div className="form-stack">
          {decks.length > 0 ? (
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <label htmlFor="vocab-flashcard-deck-select" style={{ fontWeight: 600 }}>
                Chủ đề đang học:
              </label>
              <select
                id="vocab-flashcard-deck-select"
                value={activeDeckId ?? decks[0]!.id}
                onChange={(e) => setActiveDeckId(e.target.value)}
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.masteredCards}/{d.totalCards})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {!activeDeckId ? (
            <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
              <p className="field-hint">
                Chưa có chủ đề nào được chọn. Hãy thêm chủ đề từ StartUp 1→8 hoặc tạo chủ đề riêng ở tab Kho từ vựng.
              </p>
            </div>
          ) : deckDetailQuery.isLoading ? (
            <p className="field-hint">Đang tải bộ thẻ Flashcard...</p>
          ) : deckDetailQuery.data ? (
            <FlashcardStudyPanel deck={deckDetailQuery.data} userId={userId} />
          ) : null}
        </div>
      ) : null}

      {activeTab === 'review' ? (
        <VocabularyReviewPanel decks={decks} userId={userId} />
      ) : null}
    </section>
  );
}
