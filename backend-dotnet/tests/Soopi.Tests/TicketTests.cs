using Soopi.Api.Domain.Identity;
using Soopi.Api.Domain.Shared;
using Soopi.Api.Domain.Tickets;

namespace Soopi.Tests;

public class TicketTests
{
    private static readonly DateTimeOffset Now = new(2026, 9, 26, 3, 0, 0, TimeSpan.Zero);
    private static readonly AuthenticatedActor Receptionist = Actor("NV-004", Role.RECEPTIONIST);
    private static readonly AuthenticatedActor Dispatcher = Actor("NV-001", Role.DISPATCHER);
    private static readonly AuthenticatedActor Technician = Actor("NV-002", Role.TECHNICIAN);

    private static AuthenticatedActor Actor(string employee, Role role) =>
        new(1, employee, new HashSet<Role> { role }, RolePermissions.ForRole(role), employee, null, employee);

    private static Ticket NewTicket(string warrantyStatus = "IN_WARRANTY", DateOnly? expires = null) =>
        new("TN-2026-0926-00001", "HCM", Now, null, null, null, "KH-000001", new Dictionary<string, string>(), "TB-000001",
            new Dictionary<string, string>(), "NV-004", new WarrantyAtIntake(warrantyStatus, null, expires ?? new DateOnly(2027, 1, 1), null, null, null),
            null, new Cosmetic("NONE", false, false, "NONE", "COMPLETE", null, null, true), " Không lên nguồn ", null, 150000.5m,
            SlaLevel.STANDARD_48H, Receptionist);

    private static Ticket Diagnosed(WarrantyClassification classification, string? reason = null, string? reclass = null)
    {
        var ticket = NewTicket();
        ticket.Assign("PC-1", "PSC-1", "NV-001", "NV-002", null, null, Now, Dispatcher);
        ticket.RecordInspection("PKT-1", new InspectionInput("Hỏng IC nguồn", [], false, classification, reason, null, reclass),
            new DateOnly(2026, 9, 26), Now, Technician);
        return ticket;
    }

    private static List<QcStep?> Steps(string result = "PASS") =>
        new[] { "VISUAL", "MAIN_FUNCTION", "SECONDARY", "POWER_CHARGING", "DATA", "FINAL" }.Select(step => (QcStep?)new QcStep(step, result)).ToList();

    [Fact]
    public void ExpiredQuotation_CancelsRepair_RecordsSystemAndInvitesCustomerToCollect()
    {
        var ticket = Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Hết hạn bảo hành", "Lỗi ngoài phạm vi bảo hành");
        ticket.MarkQuotationPending("BG-1", Now, Technician);
        ticket.ApproveQuotation("BG-1", Now, Dispatcher);
        var system = new AuthenticatedActor(null, "system", new HashSet<Role>(), new HashSet<Permission>(), null, null, "Hệ thống");
        ticket.ExpireQuotation("BG-1", Now.AddDays(3), system);
        Assert.Equal(TicketStatus.AWAITING_RETURN, ticket.Status);
        Assert.Equal("CANCELLED", ticket.RepairOrder!.Status);
        Assert.Equal("SYSTEM", ticket.StatusHistory[^1].Actor);
        Assert.Equal("SYSTEM", ticket.StatusHistory[^1].ActorRole);
        var message = Soopi.Api.Services.Tickets.TicketProgressMessages.For(ticket, ticket.Status,
            new Soopi.Api.Services.Tickets.PickupInfo("Trạm HCM", null, null));
        Assert.NotNull(message);
        Assert.Equal("TICKET_AWAITING_RETURN", message.Value.Type);
        Assert.Contains("tự động bị từ chối", message.Value.Message);
        Assert.Contains("Mời bạn đến nhận lại máy", message.Value.Message);
        Assert.Throws<DomainException>(() => ticket.ExpireQuotation("BG-1", Now.AddDays(4), system));
    }

    [Fact]
    public void NewTicket_StartsReceived_WithSlaAndRoundedCost()
    {
        var ticket = NewTicket();
        Assert.Equal(TicketStatus.RECEIVED, ticket.Status);
        Assert.Equal(Now.AddHours(48), ticket.Sla.DueAt);
        Assert.Equal(150001m, ticket.EstimatedCost);
        Assert.Equal("Không lên nguồn", ticket.ReportedIssue);
        Assert.Equal("Khách hàng bàn giao thiết bị, lập phiếu tiếp nhận.", ticket.StatusHistory.Single().Description);
        Assert.Throws<DomainException>(() => new Ticket("TN", "HCM", Now, null, null, null, "KH", new Dictionary<string, string>(), "TB",
            new Dictionary<string, string>(), "NV", new WarrantyAtIntake("IN_WARRANTY", null, null, null, null, null), null,
            new Cosmetic(null, false, false, null, null, null, null, CustomerAcknowledged: false), "Lỗi", null, 0, SlaLevel.EXPRESS_12H, Receptionist));
    }

    [Fact]
    public void FreeWarrantyFlow_WritesHistoryLikeJava()
    {
        var ticket = Diagnosed(WarrantyClassification.FREE_WARRANTY);
        ticket.StartFreeRepair(Now, Technician);
        ticket.RecordRepairResult("KQ-1", "Thay IC", Steps(), "PASS", null, Now, Technician);
        Assert.Equal(TicketStatus.COMPLETED, ticket.Status);
        Assert.Equal("DONE", ticket.RepairOrder!.Status);
        Assert.Equal("Trạng thái đổi từ \"Đang sửa chữa\" sang \"Hoàn thành\"", ticket.StatusHistory[^1].Description);
        Assert.Equal(5, ticket.StatusHistory.Count);
    }

    [Fact]
    public void Inspection_EnforcesWarrantyRules()
    {
        var expired = NewTicket(expires: new DateOnly(2026, 1, 1));
        expired.Assign("PC-1", "PSC-1", "NV-001", "NV-002", null, null, Now, Dispatcher);
        var input = new InspectionInput("x", [], false, WarrantyClassification.FREE_WARRANTY, null, null, null);
        Assert.Equal(ErrorCode.WARRANTY_EXPIRED_CANNOT_BE_FREE,
            Assert.Throws<DomainException>(() => expired.RecordInspection("PKT", input, new DateOnly(2026, 9, 26), Now, Technician)).Code);
        Assert.Equal(ErrorCode.OUT_OF_WARRANTY_REASON_REQUIRED,
            Assert.Throws<DomainException>(() => Diagnosed(WarrantyClassification.OUT_OF_WARRANTY)).Code);
        Assert.Equal(ErrorCode.RECLASS_NOTE_REQUIRED,
            Assert.Throws<DomainException>(() => Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Vào nước")).Code);
        Assert.Equal(TicketStatus.DIAGNOSED, Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Vào nước", "Có dấu vào nước").Status);
    }

    [Fact]
    public void RepairResult_RequiresConsistentQc()
    {
        var ticket = Diagnosed(WarrantyClassification.FREE_WARRANTY);
        ticket.StartFreeRepair(Now, Technician);
        Assert.Equal(ErrorCode.REPAIR_QC_INCONSISTENT,
            Assert.Throws<DomainException>(() => ticket.RecordRepairResult("KQ", "x", Steps("FAIL"), "PASS", null, Now, Technician)).Code);
        Assert.Equal(ErrorCode.VALIDATION_FAILED,
            Assert.Throws<DomainException>(() => ticket.RecordRepairResult("KQ", "x", Steps().Take(5).ToList(), "PASS", null, Now, Technician)).Code);
        Assert.Equal(ErrorCode.REPAIR_QC_RESULT_INVALID,
            Assert.Throws<DomainException>(() => ticket.RecordRepairResult("KQ", "x", Steps(), "OK", null, Now, Technician)).Code);
        ticket.RecordRepairResult("KQ-1", "x", Steps("FAIL"), "FAIL", null, Now, Technician);
        Assert.Equal(TicketStatus.REPAIRING, ticket.Status);
        Assert.Single(ticket.RepairOrder!.Results);
    }

    [Fact]
    public void QuotationFlow_AndInvalidTransition()
    {
        var ticket = Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Vào nước", "Có dấu vào nước");
        Assert.Equal(ErrorCode.START_REPAIR_FREE_ONLY, Assert.Throws<DomainException>(() => ticket.StartFreeRepair(Now, Technician)).Code);
        ticket.MarkQuotationPending("BG-1", Now, Technician);
        Assert.Equal(ErrorCode.QUOTE_NOT_FOUND, Assert.Throws<DomainException>(() => ticket.ApproveQuotation("BG-2", Now, Dispatcher)).Code);
        ticket.ApproveQuotation("BG-1", Now, Dispatcher);
        ticket.AcceptQuotation("BG-1", needsParts: true, Now, Receptionist, onBehalf: true);
        Assert.Equal(TicketStatus.AWAITING_PARTS, ticket.Status);
        Assert.Equal("Khách hàng đồng ý báo giá (xác nhận thay khách tại quầy).", ticket.StatusHistory[^1].Description);
        Assert.Equal("RECEPTIONIST", ticket.StatusHistory[^1].ActorRole);
        Assert.Equal(ErrorCode.TICKET_INVALID_TRANSITION,
            Assert.Throws<DomainException>(() => ticket.TransitionTo(TicketStatus.DELIVERED, Dispatcher, null, Now)).Code);
    }

    [Fact]
    public void RejectedQuotation_LeavesReasonForTechnician()
    {
        var ticket = Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Rơi vỡ", "Có dấu va đập");
        ticket.MarkQuotationPending("BG-1", Now, Technician);
        ticket.RejectQuotation("BG-1", "  Giá pin quá cao ", Now, Dispatcher);
        Assert.Equal(TicketStatus.DIAGNOSED, ticket.Status);
        Assert.Null(ticket.ActiveQuotationId);
        Assert.Equal("Yêu cầu sửa lại báo giá BG-1: Giá pin quá cao", ticket.InternalNotes[^1].Text);
        Assert.Equal("DISPATCHER", ticket.InternalNotes[^1].Role);
    }

    [Fact]
    public void AcceptedLaborOnlyQuotation_StartsRepairDirectly()
    {
        var ticket = Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Rơi vỡ", "Có dấu va đập");
        ticket.MarkQuotationPending("BG-1", Now, Technician);
        ticket.ApproveQuotation("BG-1", Now, Dispatcher);
        ticket.AcceptQuotation("BG-1", needsParts: false, Now, Receptionist, onBehalf: true);
        Assert.Equal(TicketStatus.REPAIRING, ticket.Status);
        Assert.Equal("IN_PROGRESS", ticket.RepairOrder!.Status);
    }

    [Fact]
    public async Task DeclinedQuotation_AwaitsReturn_ThenReturnsUnrepaired()
    {
        var ticket = Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Rơi vỡ", "Có dấu va đập");
        ticket.MarkQuotationPending("BG-1", Now, Technician);
        ticket.ApproveQuotation("BG-1", Now, Dispatcher);
        ticket.DeclineQuotation("BG-1", Now, Receptionist, onBehalf: true);
        Assert.Equal(TicketStatus.AWAITING_RETURN, ticket.Status);
        Assert.Equal("CANCELLED", ticket.RepairOrder!.Status);
        Assert.True(ticket.Open);
        var input = new HandoverInput("Khách", "Như lúc nhận", false, null, 5, null, true);
        await ticket.HandOverAsync("PBG-1", input, null, Now, Receptionist);
        Assert.Equal(TicketStatus.RETURNED_UNREPAIRED, ticket.Status);
        ticket.UpdateRating(3, "Đã nhận lại máy", Now.AddHours(1));
        Assert.Equal(3, ticket.Handover!.Rating);
        Assert.Equal("Trạng thái đổi từ \"Chờ trả máy\" sang \"Đã trả máy (không sửa)\"", ticket.StatusHistory[^1].Description);
    }

    [Fact]
    public void Reassign_RecordsHistory_AndRejectsSameTechnician()
    {
        var ticket = Diagnosed(WarrantyClassification.FREE_WARRANTY);
        Assert.Equal(ErrorCode.VALIDATION_FAILED, Assert.Throws<DomainException>(() => ticket.Reassign("NV-001", "NV-002", null, Now)).Code);
        Assert.Equal("NV-002", ticket.Reassign("NV-001", "NV-005", "Đổi ca", Now));
        Assert.Equal("NV-005", ticket.RepairOrder!.TechnicianId);
        Assert.Single(ticket.Assignment!.History);
    }

    [Fact]
    public async Task HandoverRating_CanBeUpdated_AndValidatesRange()
    {
        var ticket = Diagnosed(WarrantyClassification.FREE_WARRANTY);
        ticket.StartFreeRepair(Now, Technician);
        ticket.RecordRepairResult("KQ-1", "Thay IC", Steps(), "PASS", null, Now, Technician);
        var input = new HandoverInput("Khách", "Bình thường", false, "6 tháng", 4,
            new Recheck(true, true, true, true, true), true);
        var sigPng = new byte[] { 0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A };
        await ticket.HandOverAsync("PBG-1", input, () => Task.FromResult(new Signature("1", Now)), Now, Receptionist);
        Assert.Equal(TicketStatus.DELIVERED, ticket.Status);
        Assert.Equal(4, ticket.Handover!.Rating);

        // Update rating to 5
        ticket.UpdateRating(5, "  Dịch vụ tốt 🌟  ", Now.AddHours(1));
        Assert.Equal(5, ticket.Handover.Rating);
        Assert.Equal("Dịch vụ tốt 🌟", ticket.Handover.RatingComment);
        Assert.Equal(Now.AddHours(1), ticket.Handover.RatedAt);
        var handoverJson = System.Text.Json.JsonSerializer.Serialize(ticket.Handover);
        Assert.DoesNotContain("\"RatingComment\"", handoverJson);
        Assert.DoesNotContain("\"RatedAt\"", handoverJson);
        ticket.UpdateRating(4, " ", Now.AddHours(2));
        Assert.Null(ticket.Handover.RatingComment);
        Assert.Equal(Now.AddHours(2), ticket.Handover.RatedAt);

        // Invalid rating range
        Assert.Throws<DomainException>(() => ticket.UpdateRating(0, null, Now));
        Assert.Throws<DomainException>(() => ticket.UpdateRating(6, null, Now));
        ticket.UpdateRating(5, new string('a', 1000), Now);
        Assert.Equal(1000, ticket.Handover.RatingComment!.Length);
        Assert.Throws<DomainException>(() => ticket.UpdateRating(5, new string('a', 1001), Now));
    }

    [Fact]
    public void Rating_RequiresHandoverAndFinalState() =>
        Assert.Equal(ErrorCode.TICKET_INVALID_STATE, Assert.Throws<DomainException>(() => NewTicket().UpdateRating(5, null, Now)).Code);

    [Fact]
    public void ProgressMessages_TellCustomerEachStepAndPickupDetails()
    {
        var pickup = new Soopi.Api.Services.Tickets.PickupInfo("Trạm HCM", "12 Nguyễn Huệ", 1_250_000m);
        string Say(Ticket ticket, TicketStatus status) => Soopi.Api.Services.Tickets.TicketProgressMessages.For(ticket, status, pickup)!.Value.Message;

        Assert.Contains("đang kiểm tra lỗi", Say(NewTicket(), TicketStatus.INSPECTING));
        Assert.Contains("sửa miễn phí", Say(Diagnosed(WarrantyClassification.FREE_WARRANTY), TicketStatus.DIAGNOSED));
        Assert.Contains("ngoài phạm vi bảo hành (Rơi vỡ)", Say(Diagnosed(WarrantyClassification.OUT_OF_WARRANTY, "Rơi vỡ.", "Máy rơi vỡ, mất bảo hành"), TicketStatus.DIAGNOSED));
        var completed = Say(NewTicket(), TicketStatus.COMPLETED);
        Assert.Contains("tại Trạm HCM (12 Nguyễn Huệ)", completed);
        Assert.Contains("thứ Hai – thứ Bảy, 08:00 – 17:00", completed);
        Assert.Contains("1.250.000 đ", completed);
        Assert.Contains("Không phát sinh chi phí", Soopi.Api.Services.Tickets.TicketProgressMessages.For(NewTicket(), TicketStatus.COMPLETED, pickup with { AmountDue = 0 })!.Value.Message);
        Assert.Null(Soopi.Api.Services.Tickets.TicketProgressMessages.For(NewTicket(), TicketStatus.AWAITING_CUSTOMER_CONFIRMATION, pickup));
        var longAddress = pickup with { StationAddress = new string('x', 200) };
        var fitted = Soopi.Api.Services.Tickets.TicketProgressMessages.For(NewTicket(), TicketStatus.COMPLETED, longAddress)!.Value.Message;
        Assert.True(fitted.Length <= 255);
        Assert.Contains("1.250.000 đ", fitted);
        Assert.DoesNotContain("xxxx", fitted);
    }
}
