using FluentValidation;
using WorkforcePlanning.Application.DTOs;

namespace WorkforcePlanning.Application.Validators;

public class UpsertStoreConfigRequestValidator : AbstractValidator<UpsertStoreConfigRequest>
{
    public UpsertStoreConfigRequestValidator()
    {
        RuleFor(x => x.TcphTarget)
            .GreaterThan(0)
            .WithMessage("TCPH target phải lớn hơn 0.");

        RuleFor(x => x.TcphCeilingMult)
            .GreaterThan(1m)
            .LessThanOrEqualTo(2m)
            .WithMessage("Hệ số trần TCPH phải trong khoảng (1, 2].");

        RuleFor(x => x.OpenStaff).GreaterThanOrEqualTo(1);
        RuleFor(x => x.CloseStaff).GreaterThanOrEqualTo(1);
        RuleFor(x => x.MinStaffPerSlot).GreaterThanOrEqualTo(1);
        // shift codes (dim_shift_code) start on :00 / :30 only -> multiples of 30 minutes
        RuleFor(x => x.BeforeOpenMin).Must(v => v is >= 0 and <= 180 && v % 30 == 0)
            .WithMessage("Thời gian trước giờ mở cửa phải là 0, 30, 60 … 180 phút (bội số 30, theo mã ca chấm công).");
        RuleFor(x => x.AfterCloseMin).Must(v => v is >= 0 and <= 180 && v % 30 == 0)
            .WithMessage("Thời gian sau giờ đóng cửa phải là 0, 30, 60 … 180 phút (bội số 30, theo mã ca chấm công).");
        RuleFor(x => x.ClosedWeekdays)
            .Must(d => d is null || (d.All(x => x is >= 1 and <= 7) && d.Distinct().Count() < 7))
            .WithMessage("Ngày đóng cửa phải là Thứ 2 … Chủ nhật và cửa hàng phải mở ít nhất 1 ngày.");
    }
}