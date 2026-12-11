using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace EnglishAi.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class InitialCreate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:pgcrypto", ",,");

            migrationBuilder.CreateTable(
                name: "curriculum_topics",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    cefr_level = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    startup_level = table.Column<short>(type: "smallint", nullable: false),
                    unit_number = table.Column<short>(type: "smallint", nullable: false),
                    slug = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    grammar_focus = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    vocabulary_focus = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    gse_range = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    is_system_seed = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_curriculum_topics", x => x.id);
                    table.CheckConstraint("chk_curriculum_topics_cefr", "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_curriculum_topics_startup", "startup_level BETWEEN 1 AND 8");
                    table.CheckConstraint("chk_curriculum_topics_unit", "unit_number BETWEEN 0 AND 12");
                });

            migrationBuilder.CreateTable(
                name: "users",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    email = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    password_hash = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    display_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    is_guest = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    target_cefr = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false, defaultValue: "A2"),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()"),
                    updated_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_users", x => x.id);
                    table.CheckConstraint("chk_users_registered_creds", "is_guest = TRUE OR (email IS NOT NULL AND password_hash IS NOT NULL)");
                    table.CheckConstraint("chk_users_target_cefr", "target_cefr IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                });

            migrationBuilder.CreateTable(
                name: "ai_provider_configs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false, defaultValue: "Default AI Provider"),
                    provider_mode = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false, defaultValue: "OpenAiCompatible"),
                    base_url = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    api_key_encrypted = table.Column<string>(type: "text", nullable: true),
                    chat_model = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false, defaultValue: "gpt-4o-mini"),
                    stt_model = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false, defaultValue: "whisper-1"),
                    tts_model = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false, defaultValue: "tts-1"),
                    chat_path = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false, defaultValue: "/v1/chat/completions"),
                    stt_path = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false, defaultValue: "/v1/audio/transcriptions"),
                    tts_path = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false, defaultValue: "/v1/audio/speech"),
                    timeout_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 60),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()"),
                    updated_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_ai_provider_configs", x => x.id);
                    table.CheckConstraint("chk_ai_provider_configs_mode", "provider_mode IN ('OpenAiCompatible', 'CustomEndpoint', 'Mock')");
                    table.CheckConstraint("chk_ai_provider_configs_timeout", "timeout_seconds BETWEEN 5 AND 300");
                    table.ForeignKey(
                        name: "fk_ai_provider_configs_users",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "media_assets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    owner_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    storage_path = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    original_name = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    mime_type = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    size_bytes = table.Column<long>(type: "bigint", nullable: false),
                    duration_sec = table.Column<int>(type: "integer", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_media_assets", x => x.id);
                    table.CheckConstraint("chk_media_assets_duration", "duration_sec IS NULL OR duration_sec >= 0");
                    table.CheckConstraint("chk_media_assets_kind", "kind IN ('TtsListening', 'SpeakingUpload', 'SpeakingTurn', 'DialogueExaminerTts')");
                    table.CheckConstraint("chk_media_assets_size", "size_bytes > 0 AND size_bytes <= 26214400");
                    table.ForeignKey(
                        name: "fk_media_assets_users",
                        column: x => x.owner_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "syllabus_templates",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    owner_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    source_format = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "Json"),
                    cefr_min = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    cefr_max = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    is_sample_template = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    blueprint_json = table.Column<string>(type: "jsonb", nullable: false),
                    suggested_duration_sec = table.Column<int>(type: "integer", nullable: false),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_syllabus_templates", x => x.id);
                    table.CheckConstraint("chk_syllabus_templates_cefr_max", "cefr_max IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_syllabus_templates_cefr_min", "cefr_min IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_syllabus_templates_duration", "suggested_duration_sec BETWEEN 300 AND 14400");
                    table.CheckConstraint("chk_syllabus_templates_format", "source_format IN ('Json', 'Markdown', 'Csv')");
                    table.ForeignKey(
                        name: "fk_syllabus_templates_users",
                        column: x => x.owner_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "question_bank",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: true),
                    skill = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    cefr_level = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    sub_mode = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    question_type = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    prompt_text = table.Column<string>(type: "text", nullable: false),
                    passage_text = table.Column<string>(type: "text", nullable: true),
                    options_json = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    correct_answer = table.Column<string>(type: "text", nullable: true),
                    explanation = table.Column<string>(type: "text", nullable: true),
                    audio_asset_id = table.Column<Guid>(type: "uuid", nullable: true),
                    source_tag = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false, defaultValue: "Seed"),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_question_bank", x => x.id);
                    table.CheckConstraint("chk_question_bank_cefr", "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_question_bank_skill", "skill IN ('Listening', 'Speaking', 'Reading', 'Writing')");
                    table.CheckConstraint("chk_question_bank_sub_mode", "sub_mode IS NULL OR sub_mode IN ('Comprehension', 'Vocabulary', 'SentenceStructure', 'Dialogue', 'Monologue', 'GuidedWriting', 'Essay')");
                    table.CheckConstraint("chk_question_bank_type", "question_type IN ('Mcq', 'Matching', 'OpenCloze', 'GapFill', 'WritingPrompt', 'SpeakingPrompt')");
                    table.ForeignKey(
                        name: "fk_question_bank_curriculum_topics",
                        column: x => x.topic_id,
                        principalTable: "curriculum_topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_question_bank_media_assets",
                        column: x => x.audio_asset_id,
                        principalTable: "media_assets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "exams",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(250)", maxLength: 250, nullable: false),
                    mode = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    syllabus_template_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cefr_level = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    topic_ids_json = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    skills_json = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    suggested_duration_sec = table.Column<int>(type: "integer", nullable: false),
                    configured_duration_sec = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "Draft"),
                    started_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    expires_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    submitted_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true),
                    total_score = table.Column<decimal>(type: "numeric(6,2)", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(6,2)", nullable: true),
                    overall_feedback_json = table.Column<string>(type: "jsonb", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_exams", x => x.id);
                    table.CheckConstraint("chk_exams_cefr", "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_exams_configured_dur", "configured_duration_sec >= 0");
                    table.CheckConstraint("chk_exams_mode", "mode IN ('Practice', 'FourSkillExam', 'SyllabusExam')");
                    table.CheckConstraint("chk_exams_status", "status IN ('Draft', 'InProgress', 'Submitted', 'TimedOut')");
                    table.CheckConstraint("chk_exams_suggested_dur", "suggested_duration_sec >= 0");
                    table.ForeignKey(
                        name: "fk_exams_syllabus_templates",
                        column: x => x.syllabus_template_id,
                        principalTable: "syllabus_templates",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_exams_users",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    exam_id = table.Column<Guid>(type: "uuid", nullable: false),
                    skill = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false),
                    question_bank_id = table.Column<Guid>(type: "uuid", nullable: true),
                    snapshot_json = table.Column<string>(type: "jsonb", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_exam_questions", x => x.id);
                    table.CheckConstraint("chk_exam_questions_order", "order_index >= 0");
                    table.CheckConstraint("chk_exam_questions_skill", "skill IN ('Listening', 'Speaking', 'Reading', 'Writing')");
                    table.ForeignKey(
                        name: "fk_exam_questions_exams",
                        column: x => x.exam_id,
                        principalTable: "exams",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_exam_questions_question_bank",
                        column: x => x.question_bank_id,
                        principalTable: "question_bank",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "speaking_dialogues",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_id = table.Column<Guid>(type: "uuid", nullable: true),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cefr_level = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    max_turns = table.Column<short>(type: "smallint", nullable: false),
                    current_turn = table.Column<short>(type: "smallint", nullable: false, defaultValue: (short)1),
                    status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "InProgress"),
                    final_feedback_json = table.Column<string>(type: "jsonb", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()"),
                    completed_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_speaking_dialogues", x => x.id);
                    table.CheckConstraint("chk_speaking_dialogues_cefr", "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.CheckConstraint("chk_speaking_dialogues_max_turns", "max_turns BETWEEN 3 AND 6");
                    table.CheckConstraint("chk_speaking_dialogues_status", "status IN ('InProgress', 'Completed')");
                    table.ForeignKey(
                        name: "fk_speaking_dialogues_curriculum_topics",
                        column: x => x.topic_id,
                        principalTable: "curriculum_topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_speaking_dialogues_exams",
                        column: x => x.exam_id,
                        principalTable: "exams",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_speaking_dialogues_users",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "writing_submissions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_id = table.Column<Guid>(type: "uuid", nullable: true),
                    topic_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cefr_level = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    task_type = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false, defaultValue: "Email"),
                    prompt_text = table.Column<string>(type: "text", nullable: false),
                    min_words = table.Column<int>(type: "integer", nullable: false, defaultValue: 25),
                    max_words = table.Column<int>(type: "integer", nullable: false, defaultValue: 250),
                    essay_text = table.Column<string>(type: "text", nullable: true),
                    word_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    score = table.Column<decimal>(type: "numeric(6,2)", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(6,2)", nullable: false, defaultValue: 20m),
                    rubric_feedback_json = table.Column<string>(type: "jsonb", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()"),
                    submitted_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_writing_submissions", x => x.id);
                    table.CheckConstraint("chk_writing_submissions_cefr", "cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')");
                    table.ForeignKey(
                        name: "fk_writing_submissions_curriculum_topics",
                        column: x => x.topic_id,
                        principalTable: "curriculum_topics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_writing_submissions_exams",
                        column: x => x.exam_id,
                        principalTable: "exams",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_writing_submissions_users",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_answers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    exam_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_answer_text = table.Column<string>(type: "text", nullable: true),
                    audio_asset_id = table.Column<Guid>(type: "uuid", nullable: true),
                    transcript = table.Column<string>(type: "text", nullable: true),
                    is_correct = table.Column<bool>(type: "boolean", nullable: true),
                    score = table.Column<decimal>(type: "numeric(6,2)", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(6,2)", nullable: false, defaultValue: 1m),
                    ai_feedback_json = table.Column<string>(type: "jsonb", nullable: true),
                    answered_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_exam_answers", x => x.id);
                    table.ForeignKey(
                        name: "fk_exam_answers_exam_questions",
                        column: x => x.exam_question_id,
                        principalTable: "exam_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_exam_answers_exams",
                        column: x => x.exam_id,
                        principalTable: "exams",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_exam_answers_media_assets",
                        column: x => x.audio_asset_id,
                        principalTable: "media_assets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "speaking_turns",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    dialogue_id = table.Column<Guid>(type: "uuid", nullable: false),
                    turn_index = table.Column<short>(type: "smallint", nullable: false),
                    ai_question_text = table.Column<string>(type: "text", nullable: false),
                    ai_audio_asset_id = table.Column<Guid>(type: "uuid", nullable: true),
                    user_audio_asset_id = table.Column<Guid>(type: "uuid", nullable: true),
                    user_transcript = table.Column<string>(type: "text", nullable: true),
                    turn_notes_json = table.Column<string>(type: "jsonb", nullable: true),
                    created_at_utc = table.Column<DateTimeOffset>(type: "timestamptz", nullable: false, defaultValueSql: "NOW()")
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_speaking_turns", x => x.id);
                    table.CheckConstraint("chk_speaking_turns_idx", "turn_index >= 1");
                    table.ForeignKey(
                        name: "fk_speaking_turns_ai_media_assets",
                        column: x => x.ai_audio_asset_id,
                        principalTable: "media_assets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_speaking_turns_speaking_dialogues",
                        column: x => x.dialogue_id,
                        principalTable: "speaking_dialogues",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_speaking_turns_user_media_assets",
                        column: x => x.user_audio_asset_id,
                        principalTable: "media_assets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "ix_ai_provider_configs_user_active",
                table: "ai_provider_configs",
                columns: new[] { "user_id", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_curriculum_topics_cefr_startup",
                table: "curriculum_topics",
                columns: new[] { "cefr_level", "startup_level", "unit_number" });

            migrationBuilder.CreateIndex(
                name: "ix_curriculum_topics_slug",
                table: "curriculum_topics",
                column: "slug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_answers_audio_asset_id",
                table: "exam_answers",
                column: "audio_asset_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_answers_exam_question",
                table: "exam_answers",
                columns: new[] { "exam_id", "exam_question_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_answers_exam_question_id",
                table: "exam_answers",
                column: "exam_question_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_exam_order",
                table: "exam_questions",
                columns: new[] { "exam_id", "order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_question_bank_id",
                table: "exam_questions",
                column: "question_bank_id");

            migrationBuilder.CreateIndex(
                name: "ix_exams_active_expiry",
                table: "exams",
                columns: new[] { "status", "expires_at_utc" },
                filter: "status = 'InProgress'");

            migrationBuilder.CreateIndex(
                name: "ix_exams_syllabus_template_id",
                table: "exams",
                column: "syllabus_template_id");

            migrationBuilder.CreateIndex(
                name: "ix_exams_user_created",
                table: "exams",
                columns: new[] { "user_id", "created_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ix_media_assets_owner",
                table: "media_assets",
                columns: new[] { "owner_user_id", "created_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ix_question_bank_audio_asset_id",
                table: "question_bank",
                column: "audio_asset_id");

            migrationBuilder.CreateIndex(
                name: "ix_question_bank_filter",
                table: "question_bank",
                columns: new[] { "cefr_level", "skill", "topic_id" });

            migrationBuilder.CreateIndex(
                name: "ix_question_bank_topic_id",
                table: "question_bank",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_speaking_dialogues_exam_id",
                table: "speaking_dialogues",
                column: "exam_id");

            migrationBuilder.CreateIndex(
                name: "ix_speaking_dialogues_topic_id",
                table: "speaking_dialogues",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_speaking_dialogues_user",
                table: "speaking_dialogues",
                columns: new[] { "user_id", "created_at_utc" });

            migrationBuilder.CreateIndex(
                name: "ix_speaking_turns_ai_audio_asset_id",
                table: "speaking_turns",
                column: "ai_audio_asset_id");

            migrationBuilder.CreateIndex(
                name: "ix_speaking_turns_dialogue_idx",
                table: "speaking_turns",
                columns: new[] { "dialogue_id", "turn_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_speaking_turns_user_audio_asset_id",
                table: "speaking_turns",
                column: "user_audio_asset_id");

            migrationBuilder.CreateIndex(
                name: "ix_syllabus_templates_owner_user_id",
                table: "syllabus_templates",
                column: "owner_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_syllabus_templates_sample_owner",
                table: "syllabus_templates",
                columns: new[] { "is_sample_template", "owner_user_id" });

            migrationBuilder.CreateIndex(
                name: "ix_users_email",
                table: "users",
                column: "email",
                unique: true,
                filter: "email IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_writing_submissions_exam_id",
                table: "writing_submissions",
                column: "exam_id");

            migrationBuilder.CreateIndex(
                name: "ix_writing_submissions_topic_id",
                table: "writing_submissions",
                column: "topic_id");

            migrationBuilder.CreateIndex(
                name: "ix_writing_submissions_user",
                table: "writing_submissions",
                columns: new[] { "user_id", "created_at_utc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ai_provider_configs");

            migrationBuilder.DropTable(
                name: "exam_answers");

            migrationBuilder.DropTable(
                name: "speaking_turns");

            migrationBuilder.DropTable(
                name: "writing_submissions");

            migrationBuilder.DropTable(
                name: "exam_questions");

            migrationBuilder.DropTable(
                name: "speaking_dialogues");

            migrationBuilder.DropTable(
                name: "question_bank");

            migrationBuilder.DropTable(
                name: "exams");

            migrationBuilder.DropTable(
                name: "curriculum_topics");

            migrationBuilder.DropTable(
                name: "media_assets");

            migrationBuilder.DropTable(
                name: "syllabus_templates");

            migrationBuilder.DropTable(
                name: "users");
        }
    }
}
