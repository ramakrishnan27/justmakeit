using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Settings;

namespace Platform.Email.Workers;

/// <summary>
/// Looks for campaigns that are due on a timer and hands them to <see cref="ICampaignSender"/>. Runs inside the API process (there is
/// no separate worker). A failed look is logged and tried again at the next tick: nothing a look does may stop the application.
/// </summary>
public sealed class CampaignSendWorker(
    IServiceScopeFactory scopes, IOptions<EmailOptions> options, ILogger<CampaignSendWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = options.Value.Campaigns;
        if (!settings.WorkerEnabled)
        {
            logger.LogInformation("The campaign sender is turned off (Email:Campaigns:WorkerEnabled).");
            return;
        }

        try
        {
            await Task.Delay(TimeSpan.FromSeconds(settings.StartupDelaySeconds), stoppingToken);
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(settings.PollSeconds));
            do
            {
                await LookOnceAsync(stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Shutting down.
        }
    }

    private async Task LookOnceAsync(CancellationToken stoppingToken)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var sent = await scope.ServiceProvider.GetRequiredService<ICampaignSender>().ProcessDueAsync(stoppingToken);
            if (sent > 0)
            {
                logger.LogInformation("Sent {Count} campaign email(s).", sent);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Looking for campaigns to send failed; trying again at the next tick.");
        }
    }
}
