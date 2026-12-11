using EnglishAi.Api.Extensions;
using EnglishAi.Application.DTOs;
using EnglishAi.Application.Services;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EnglishAi.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/vocabulary")]
public sealed class VocabularyController : ControllerBase
{
    private readonly VocabularyService _vocabulary;
    private readonly IValidator<ImportCurriculumTopicRequest> _importValidator;
    private readonly IValidator<CreateCustomDeckRequest> _createDeckValidator;
    private readonly IValidator<UpsertVocabularyCardRequest> _cardValidator;
    private readonly IValidator<GenerateVocabularyReviewRequest> _reviewGenValidator;
    private readonly IValidator<SubmitVocabularyReviewRequest> _reviewSubmitValidator;

    public VocabularyController(
        VocabularyService vocabulary,
        IValidator<ImportCurriculumTopicRequest> importValidator,
        IValidator<CreateCustomDeckRequest> createDeckValidator,
        IValidator<UpsertVocabularyCardRequest> cardValidator,
        IValidator<GenerateVocabularyReviewRequest> reviewGenValidator,
        IValidator<SubmitVocabularyReviewRequest> reviewSubmitValidator)
    {
        _vocabulary = vocabulary;
        _importValidator = importValidator;
        _createDeckValidator = createDeckValidator;
        _cardValidator = cardValidator;
        _reviewGenValidator = reviewGenValidator;
        _reviewSubmitValidator = reviewSubmitValidator;
    }

    [HttpGet("decks")]
    [ProducesResponseType(typeof(VocabularyDeckListResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListDecks(CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.ListDecksAsync(userId, ct);
        return Ok(result);
    }

    [HttpGet("decks/{deckId:guid}")]
    [ProducesResponseType(typeof(VocabularyDeckDetailDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetDeck(Guid deckId, CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.GetDeckAsync(userId, deckId, ct);
        return Ok(result);
    }

    [HttpPost("decks/import-topic")]
    [ProducesResponseType(typeof(VocabularyDeckDetailDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> ImportCurriculumTopic(
        [FromBody] ImportCurriculumTopicRequest request,
        CancellationToken ct)
    {
        await _importValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.ImportCurriculumTopicAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("decks")]
    [ProducesResponseType(typeof(VocabularyDeckDetailDto), StatusCodes.Status201Created)]
    public async Task<IActionResult> CreateCustomDeck(
        [FromBody] CreateCustomDeckRequest request,
        CancellationToken ct)
    {
        await _createDeckValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.CreateCustomDeckAsync(userId, request, ct);
        return CreatedAtAction(nameof(GetDeck), new { deckId = result.Id }, result);
    }

    [HttpDelete("decks/{deckId:guid}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> DeleteDeck(Guid deckId, CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        await _vocabulary.DeleteDeckAsync(userId, deckId, ct);
        return NoContent();
    }

    [HttpPost("decks/{deckId:guid}/cards")]
    [ProducesResponseType(typeof(VocabularyCardDto), StatusCodes.Status201Created)]
    public async Task<IActionResult> AddCard(
        Guid deckId,
        [FromBody] UpsertVocabularyCardRequest request,
        CancellationToken ct)
    {
        await _cardValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.AddCardAsync(userId, deckId, request, ct);
        return StatusCode(StatusCodes.Status201Created, result);
    }

    [HttpPost("decks/{deckId:guid}/generate-more")]
    [ProducesResponseType(typeof(VocabularyDeckDetailDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GenerateMoreCards(
        Guid deckId,
        [FromBody] GenerateMoreCardsRequest? request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.GenerateMoreCardsAsync(userId, deckId, request ?? new GenerateMoreCardsRequest(), ct);
        return Ok(result);
    }

    [HttpPut("cards/{cardId:guid}")]
    [ProducesResponseType(typeof(VocabularyCardDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> UpdateCard(
        Guid cardId,
        [FromBody] UpsertVocabularyCardRequest request,
        CancellationToken ct)
    {
        await _cardValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.UpdateCardAsync(userId, cardId, request, ct);
        return Ok(result);
    }

    [HttpPatch("cards/{cardId:guid}/mastery")]
    [ProducesResponseType(typeof(VocabularyCardDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> UpdateCardMastery(
        Guid cardId,
        [FromBody] UpdateCardMasteryRequest request,
        CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.UpdateCardMasteryAsync(userId, cardId, request, ct);
        return Ok(result);
    }

    [HttpDelete("cards/{cardId:guid}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> DeleteCard(Guid cardId, CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        await _vocabulary.DeleteCardAsync(userId, cardId, ct);
        return NoContent();
    }

    [HttpPost("cards/{cardId:guid}/pronounce")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> PronounceCard(Guid cardId, CancellationToken ct)
    {
        var userId = User.GetRequiredUserId();
        var (bytes, contentType) = await _vocabulary.PronounceCardAsync(userId, cardId, ct);
        return File(bytes, contentType);
    }

    [HttpPost("review/generate")]
    [ProducesResponseType(typeof(GenerateVocabularyReviewResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> GenerateReview(
        [FromBody] GenerateVocabularyReviewRequest request,
        CancellationToken ct)
    {
        await _reviewGenValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.GenerateReviewAsync(userId, request, ct);
        return Ok(result);
    }

    [HttpPost("review/submit")]
    [ProducesResponseType(typeof(SubmitVocabularyReviewResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> SubmitReview(
        [FromBody] SubmitVocabularyReviewRequest request,
        CancellationToken ct)
    {
        await _reviewSubmitValidator.ValidateAndThrowAsync(request, ct);
        var userId = User.GetRequiredUserId();
        var result = await _vocabulary.SubmitReviewAsync(userId, request, ct);
        return Ok(result);
    }
}
