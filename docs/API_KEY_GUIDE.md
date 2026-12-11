# Hướng dẫn lấy và cấu hình API Key cho hệ thống

Hệ thống **AI English Learning Platform** hỗ trợ kết nối linh hoạt tới các nhà cung cấp AI thông qua **AI Settings (`/settings/ai`)** trên giao diện web.

---
**AI Đức hay dùng** 
- **Groq**
   + Sử dụng cho STT
   + model: whisper-large-v3-turbo
   + Chat base: https://api.groq.com/openai
   + Có hướng dẫn lấy bên dưới 4M/tháng
- **Azure Speech Pronunciation Assessment (Optional)**
   + Tự xem hướng dẫn lấy Azure Speech Pronunciation Assessment
   + 5h / tháng.
   + Không lấy cũng được, con này đánh giá mình phát âm, còn nếu không có nó sẽ đánh giá sự tự tin của mình và thời gian nói thôi. 

- **DeepSeek**
   + Sử dụng cho Chat
   + model: deepseek-v4.1-flash
   + Chat base: https://1gw.gwai.cloud
   + sk-ant-api03-egYl0REYojEFaerZt2vZ76HtOFGqtD1414OGTfAazeonNIVP4j7SdN6UX2WO0MCOvW7TD5ZZA6R4NkAcaqNYtw

---
## 1. Các thành phần AI mà hệ thống sử dụng

Hệ thống sử dụng 3 nhóm API:

1. **Chat / LLM** (`/v1/chat/completions` hoặc Anthropic `/v1/messages`): Tạo đề thi, bài đọc/viết, chấm bài Writing, hội thoại Speaking.
2. **Speech-to-Text (STT)** (`/v1/audio/transcriptions`): Chuyển giọng nói thành văn bản cho kỹ năng Speaking.
3. **Text-to-Speech (TTS)** (`/v1/audio/speech`): Tạo file âm thanh cho kỹ năng Listening và phản hồi Speaking.

> **Gợi ý chọn nhanh:**
> - Muốn **1 key dùng cho cả 3** (Chat + STT + TTS): dùng **OpenAI**.
> - Muốn **miễn phí / chi phí thấp**: kết hợp chế độ **CustomEndpoint** (ví dụ: Chat dùng **Google Gemini** hoặc **Groq**, STT dùng **Groq Whisper**, TTS dùng **OpenAI** hoặc dịch vụ TTS tương thích).

---

## 2. Cách lấy API Key từ các nhà cung cấp phổ biến

### A. OpenAI (Đầy đủ Chat + STT + TTS)
1. Truy cập [OpenAI Platform](https://platform.openai.com/) và đăng nhập.
2. Vào mục **API keys** (`https://platform.openai.com/api-keys`).
3. Bấm **Create new secret key**, đặt tên rồi sao chép key (`sk-...`).
4. Vào **Settings -> Billing** để nạp credit (tối thiểu thường \$5) nếu tài khoản chưa có số dư.
5. Cấu hình trong `/settings/ai`:
   - **Provider Mode**: `OpenAiCompatible`
   - **Base URL**: `https://api.openai.com/v1`
   - **Chat Model**: `gpt-4o-mini` (hoặc `gpt-4o`)
   - **STT Model**: `whisper-1`
   - **TTS Model**: `tts-1`

---

### B. Google Gemini (Có Free Tier cho Chat)
1. Truy cập [Google AI Studio](https://aistudio.google.com/apikey) và đăng nhập bằng tài khoản Google.
2. Bấm **Create API key**, chọn project rồi sao chép key (`AIza...`).
3. Cấu hình trong `/settings/ai` (dùng qua endpoint tương thích OpenAI):
   - **Provider Mode**: `OpenAiCompatible` (hoặc `CustomEndpoint` nếu chỉ dùng cho Chat)
   - **Base URL**: `https://generativelanguage.googleapis.com/v1beta/openai`
   - **Chat Model**: `gemini-2.5-flash` (hoặc `gemini-2.0-flash`)

> **Lưu ý:** Gemini OpenAI-compatible endpoint chủ yếu phục vụ **Chat**. Nếu cần STT/TTS, bạn nên chuyển sang **CustomEndpoint** để tách riêng STT/TTS sang OpenAI hoặc Groq.

---

### C. Groq (Tốc độ cao, có Free Tier cho Chat & STT Whisper)
1. Truy cập [Groq Console](https://console.groq.com/keys) và đăng nhập.
2. Bấm **Create API Key**, đặt tên và sao chép key (`gsk_...`).
3. Cấu hình:
   - **Base URL**: `https://api.groq.com/openai/v1`
   - **Chat Model**: `llama-3.3-70b-versatile`
   - **STT Model**: `whisper-large-v3-turbo`

---

### D. OpenRouter (1 API Key dùng nhiều model Chat)
1. Truy cập [OpenRouter Keys](https://openrouter.ai/keys) và đăng nhập.
2. Bấm **Create Key**, sao chép key (`sk-or-v1-...`).
3. Cấu hình:
   - **Base URL**: `https://openrouter.ai/api/v1`
   - **Chat Model**: ví dụ `openai/gpt-4o-mini` hoặc `google/gemini-2.0-flash-001`

---

### E. Anthropic Claude (Chỉ Chat)
1. Truy cập [Anthropic Console](https://console.anthropic.com/settings/keys) và đăng nhập.
2. Bấm **Create Key** (`sk-ant-...`) và nạp credit trong **Billing**.
3. Cấu hình trong `/settings/ai`:
   - **Provider Mode**: `Anthropic`
   - **Base URL**: `https://api.anthropic.com`
   - **Chat Model**: `claude-3-5-sonnet-latest` (hoặc `claude-3-5-haiku-latest`)

---

### F. Chạy Local miễn phí với Ollama / LM Studio (Không cần API Key)
1. Cài [Ollama](https://ollama.com/) hoặc [LM Studio](https://lmstudio.ai/) trên máy/server và tải model (ví dụ `ollama pull qwen2.5:7b`).
2. Nếu backend chạy trong Docker, dùng `http://host.docker.internal:11434/v1` (Ollama) hoặc `http://host.docker.internal:1234/v1` (LM Studio).
3. Đảm bảo `AI_ALLOWED_INTERNAL_HOSTS` trong file `.env` có chứa `host.docker.internal` (mặc định đã bật).

---

## 3. Cách nhập API Key vào ứng dụng

1. Mở ứng dụng web (ví dụ `http://<IP-SERVER>:3000` hoặc `http://localhost:3000`).
2. Đăng nhập và truy cập trang **AI Settings** (`/settings/ai`).
3. Chọn **Provider Mode**:
   - `OpenAiCompatible`: dùng chung 1 Base URL và 1 API Key.
   - `CustomEndpoint`: tách riêng URL, model và API Key cho **Chat**, **STT**, **TTS**.
   - `Anthropic`: dùng cho Claude API.
   - `Mock`: dùng cho môi trường test offline (`mock-ai`).
4. Điền **Base URL**, **API Key**, **Model**, sau đó bấm **Test Connection** để kiểm tra kết nối trước khi bấm **Save**.

---

## 4. Lưu ý bảo mật

- API Key bạn nhập trên giao diện được backend mã hóa bằng **ASP.NET Core Data Protection** và lưu trong PostgreSQL (key ring nằm trong volume `dataprotection_keys`).
- Giao diện chỉ hiển thị dạng che ký tự (masked key), không trả ngược key gốc ra trình duyệt.
- Không commit file `.env` hoặc API Key thật lên GitHub.
