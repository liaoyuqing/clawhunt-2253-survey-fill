export type SurveyState = 'available' | 'not_eligible' | 'not_open' | 'closed' | 'submitted';

export type QuestionType = 'single' | 'multi' | 'rating' | 'text';

export type RatingScale = 'star5' | 'nps';

export interface SurveyOption {
  key: string;
  label: string;
}

export interface SurveyQuestion {
  id: string;
  title: string;
  type: QuestionType;
  required: boolean;
  options?: SurveyOption[];
  max_select?: number;
  scale?: RatingScale;
  max_length?: number;
  placeholder?: string;
}

export interface Survey {
  event_id: string;
  title: string;
  intro?: string;
  state: SurveyState;
  open_at?: string;
  questions: SurveyQuestion[];
}

export type AnswerValue = string | string[] | number | null;

export type AnswerMap = Record<string, AnswerValue>;

export interface QuestionError {
  question_id: string;
  message: string;
}

export interface SubmitPayload {
  answers: AnswerMap;
}

export interface ApiError422 {
  status: 422;
  errors: QuestionError[];
}

export const EMPTY_ANSWER: AnswerValue = null;
