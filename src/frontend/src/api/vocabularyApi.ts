import type {
  CreateCustomDeckRequest,
  GenerateMoreCardsRequest,
  GenerateVocabularyReviewRequest,
  GenerateVocabularyReviewResponse,
  ImportCurriculumTopicRequest,
  SubmitVocabularyReviewRequest,
  SubmitVocabularyReviewResponse,
  UpsertVocabularyCardRequest,
  VocabularyCardDto,
  VocabularyDeckDetailDto,
  VocabularyDeckListResponse,
} from '../types/vocabulary';
import { apiFetch, apiFetchBlob } from './client';

export const vocabularyApi = {
  listDecks(): Promise<VocabularyDeckListResponse> {
    return apiFetch<VocabularyDeckListResponse>('/api/vocabulary/decks');
  },

  getDeck(deckId: string): Promise<VocabularyDeckDetailDto> {
    return apiFetch<VocabularyDeckDetailDto>(`/api/vocabulary/decks/${encodeURIComponent(deckId)}`);
  },

  importCurriculumTopic(payload: ImportCurriculumTopicRequest): Promise<VocabularyDeckDetailDto> {
    return apiFetch<VocabularyDeckDetailDto>('/api/vocabulary/decks/import-topic', {
      method: 'POST',
      body: payload,
    });
  },

  createCustomDeck(payload: CreateCustomDeckRequest): Promise<VocabularyDeckDetailDto> {
    return apiFetch<VocabularyDeckDetailDto>('/api/vocabulary/decks', {
      method: 'POST',
      body: payload,
    });
  },

  deleteDeck(deckId: string): Promise<void> {
    return apiFetch<void>(`/api/vocabulary/decks/${encodeURIComponent(deckId)}`, {
      method: 'DELETE',
    });
  },

  addCard(deckId: string, payload: UpsertVocabularyCardRequest): Promise<VocabularyCardDto> {
    return apiFetch<VocabularyCardDto>(
      `/api/vocabulary/decks/${encodeURIComponent(deckId)}/cards`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  generateMoreCards(
    deckId: string,
    payload: GenerateMoreCardsRequest = {}
  ): Promise<VocabularyDeckDetailDto> {
    return apiFetch<VocabularyDeckDetailDto>(
      `/api/vocabulary/decks/${encodeURIComponent(deckId)}/generate-more`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  updateCard(cardId: string, payload: UpsertVocabularyCardRequest): Promise<VocabularyCardDto> {
    return apiFetch<VocabularyCardDto>(`/api/vocabulary/cards/${encodeURIComponent(cardId)}`, {
      method: 'PUT',
      body: payload,
    });
  },

  updateCardMastery(cardId: string, isMastered: boolean): Promise<VocabularyCardDto> {
    return apiFetch<VocabularyCardDto>(
      `/api/vocabulary/cards/${encodeURIComponent(cardId)}/mastery`,
      {
        method: 'PATCH',
        body: { isMastered },
      }
    );
  },

  deleteCard(cardId: string): Promise<void> {
    return apiFetch<void>(`/api/vocabulary/cards/${encodeURIComponent(cardId)}`, {
      method: 'DELETE',
    });
  },

  pronounceCard(cardId: string): Promise<Blob> {
    return apiFetchBlob(`/api/vocabulary/cards/${encodeURIComponent(cardId)}/pronounce`, {
      method: 'POST',
    });
  },

  generateReview(
    payload: GenerateVocabularyReviewRequest
  ): Promise<GenerateVocabularyReviewResponse> {
    return apiFetch<GenerateVocabularyReviewResponse>('/api/vocabulary/review/generate', {
      method: 'POST',
      body: payload,
    });
  },

  submitReview(payload: SubmitVocabularyReviewRequest): Promise<SubmitVocabularyReviewResponse> {
    return apiFetch<SubmitVocabularyReviewResponse>('/api/vocabulary/review/submit', {
      method: 'POST',
      body: payload,
    });
  },
};
