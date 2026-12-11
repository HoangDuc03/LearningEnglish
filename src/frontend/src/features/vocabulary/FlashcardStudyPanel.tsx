import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import { vocabularyApi } from '../../api/vocabularyApi';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import type { ProblemDetails } from '../../types/common';
import type { VocabularyCardDto, VocabularyDeckDetailDto } from '../../types/vocabulary';

interface FlashcardStudyPanelProps {
  deck: VocabularyDeckDetailDto;
  userId: string;
}

export function FlashcardStudyPanel({ deck, userId }: FlashcardStudyPanelProps) {
  const queryClient = useQueryClient();
  const [filterMode, setFilterMode] = useState<'all' | 'unmastered'>('all');
  const [orderIds, setOrderIds] = useState<string[] | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    setOrderIds(null);
    setCurrentIndex(0);
    setIsFlipped(false);
    setProblem(null);
  }, [deck.id]);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  const visibleCards = useMemo(() => {
    const base =
      filterMode === 'unmastered' ? deck.cards.filter((c) => !c.isMastered) : deck.cards;
    if (!orderIds) {
      return base;
    }
    const map = new Map(base.map((c) => [c.id, c]));
    const ordered = orderIds.map((id) => map.get(id)).filter((c): c is VocabularyCardDto => Boolean(c));
    const missing = base.filter((c) => !orderIds.includes(c.id));
    return [...ordered, ...missing];
  }, [deck.cards, filterMode, orderIds]);

  const safeIndex = visibleCards.length > 0 ? Math.min(currentIndex, visibleCards.length - 1) : 0;
  const currentCard = visibleCards[safeIndex] ?? null;

  const goPrev = useCallback(() => {
    if (visibleCards.length <= 1) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev <= 0 ? visibleCards.length - 1 : prev - 1));
  }, [visibleCards.length]);

  const goNext = useCallback(() => {
    if (visibleCards.length <= 1) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev >= visibleCards.length - 1 ? 0 : prev + 1));
  }, [visibleCards.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsFlipped((f) => !f);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev]);

  const masteryMutation = useMutation({
    mutationFn: ({ cardId, isMastered }: { cardId: string; isMastered: boolean }) =>
      vocabularyApi.updateCardMastery(cardId, isMastered),
    onSuccess: () => {
      setProblem(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.deck(deck.id, userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to update mastery status')),
  });

  const handlePronounce = async (card: VocabularyCardDto) => {
    if (isSpeaking) return;
    setIsSpeaking(true);
    try {
      const blob = await vocabularyApi.pronounceCard(card.id);
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setIsSpeaking(false);
        audio.onerror = () => setIsSpeaking(false);
        await audio.play();
        return;
      }
    } catch {
      // Fallback to browser Web Speech API
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utter = new SpeechSynthesisUtterance(card.word);
          utter.lang = 'en-US';
          utter.onend = () => setIsSpeaking(false);
          utter.onerror = () => setIsSpeaking(false);
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          // ignore
        }
      }
    }
    setIsSpeaking(false);
  };

  const handleShuffle = () => {
    const ids = [...visibleCards.map((c) => c.id)];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = ids[i]!;
      ids[i] = ids[j]!;
      ids[j] = tmp;
    }
    setOrderIds(ids);
    setCurrentIndex(0);
    setIsFlipped(false);
  };

  return (
    <div className="form-stack">
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0 }}>{deck.title}</h2>
            <CefrBadge level={deck.cefrLevel} />
          </div>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            Đã nhớ: <strong>{deck.masteredCards}/{deck.totalCards}</strong> ({deck.masteryPercent}%)
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={filterMode === 'all' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => {
              setFilterMode('all');
              setCurrentIndex(0);
              setIsFlipped(false);
            }}
          >
            Tất cả ({deck.totalCards})
          </button>
          <button
            type="button"
            className={filterMode === 'unmastered' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => {
              setFilterMode('unmastered');
              setCurrentIndex(0);
              setIsFlipped(false);
            }}
          >
            Chưa nhớ ({deck.totalCards - deck.masteredCards})
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleShuffle}>
            Trộn thẻ
          </button>
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {!currentCard ? (
        <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {deck.cards.length === 0
              ? 'Chủ đề này chưa có từ vựng nào. Hãy thêm từ ở tab Kho từ vựng.'
              : 'Tuyệt vời! Bạn đã đánh dấu nhớ toàn bộ từ trong bộ lọc này.'}
          </p>
        </div>
      ) : (
        <div className="form-stack" style={{ alignItems: 'center' }}>
          <div className="flashcard-stage">
            <button
              type="button"
              className="flashcard-nav-btn"
              aria-label="Previous flashcard"
              onClick={goPrev}
              disabled={visibleCards.length <= 1}
            >
              &#8592;
            </button>

            <div className="flashcard-perspective">
              <div
                role="button"
                tabIndex={0}
                aria-label={isFlipped ? 'Flip flashcard to front' : 'Flip flashcard to back'}
                aria-pressed={isFlipped}
                className={`flashcard-inner${isFlipped ? ' is-flipped' : ''}`}
                onClick={() => setIsFlipped((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsFlipped((prev) => !prev);
                  }
                }}
              >
                <div className="flashcard-face flashcard-front">
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'center' }}>
                    {currentCard.partOfSpeech ? (
                      <span className="tag-chip">{currentCard.partOfSpeech}</span>
                    ) : null}
                    {currentCard.isMastered ? (
                      <span className="tag-chip" style={{ background: '#dcfce7', color: '#166534' }}>
                        Đã nhớ
                      </span>
                    ) : null}
                  </div>
                  <div className="flashcard-word">{currentCard.word}</div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Pronounce word"
                    disabled={isSpeaking}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handlePronounce(currentCard);
                    }}
                  >
                    {isSpeaking ? 'Đang đọc...' : '🔊 Nghe phát âm'}
                  </button>
                  <span className="field-hint">Nhấn vào thẻ (hoặc phím Space) để lật xem nghĩa</span>
                </div>

                <div className="flashcard-face flashcard-back">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <span className="flashcard-word-small">{currentCard.word}</span>
                    {currentCard.ipa ? <span className="flashcard-ipa">{currentCard.ipa}</span> : null}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '0.25rem 0.6rem', fontSize: '0.85rem' }}
                      aria-label="Pronounce word on back"
                      disabled={isSpeaking}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePronounce(currentCard);
                      }}
                    >
                      🔊
                    </button>
                  </div>

                  <div className="flashcard-meaning-block">
                    <div>
                      <strong>English meaning:</strong> {currentCard.englishMeaning}
                    </div>
                    <div>
                      <strong>Nghĩa tiếng Việt:</strong> {currentCard.vietnameseMeaning}
                    </div>
                    {currentCard.exampleSentence ? (
                      <div className="field-hint" style={{ fontStyle: 'italic', marginTop: '0.35rem' }}>
                        “{currentCard.exampleSentence}”
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="flashcard-nav-btn"
              aria-label="Next flashcard"
              onClick={goNext}
              disabled={visibleCards.length <= 1}
            >
              &#8594;
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <span className="field-hint" style={{ fontWeight: 600 }}>
              Thẻ {safeIndex + 1} / {visibleCards.length}
            </span>

            <button
              type="button"
              className={!currentCard.isMastered ? 'btn btn-primary' : 'btn btn-secondary'}
              disabled={masteryMutation.isPending}
              onClick={() =>
                masteryMutation.mutate({ cardId: currentCard.id, isMastered: false })
              }
            >
              Chưa nhớ
            </button>

            <button
              type="button"
              className={currentCard.isMastered ? 'btn btn-primary' : 'btn btn-secondary'}
              disabled={masteryMutation.isPending}
              onClick={() =>
                masteryMutation.mutate({ cardId: currentCard.id, isMastered: true })
              }
            >
              Đã nhớ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
