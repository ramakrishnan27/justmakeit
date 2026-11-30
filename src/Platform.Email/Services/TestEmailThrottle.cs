using System.Threading.RateLimiting;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>
/// A fixed number of test emails per organization per minute (<c>Email:TestsPerMinute</c>), counted in this process: with several
/// instances each counts its own.
/// </summary>
public sealed class TestEmailThrottle : ITestEmailThrottle, IDisposable
{
    private readonly PartitionedRateLimiter<Guid> _limiter;

    public TestEmailThrottle(IOptions<EmailOptions> options)
    {
        // Read when first used, so a test or a deployment can override it.
        _limiter = PartitionedRateLimiter.Create<Guid, Guid>(agencyId => RateLimitPartition.GetFixedWindowLimiter(
            agencyId,
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = options.Value.TestsPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
    }

    public bool TryTake(Guid agencyId)
    {
        using var lease = _limiter.AttemptAcquire(agencyId);
        return lease.IsAcquired;
    }

    public void Dispose() => _limiter.Dispose();
}
