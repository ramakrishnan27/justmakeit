using Dapper;
using Platform.Email.Interfaces;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>The two questions asked before anything is done with a campaign.</summary>
public abstract class CampaignAccessRepository(IDbConnectionFactory connections) : ICampaignAccessRepository
{
    protected IDbConnectionFactory Connections { get; } = connections;

    public async Task<bool> OrganizationHasCampaignsAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM agencies WHERE id = @agencyId AND business_model <> 'creator')",
            new { agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            EmailSql.WorkspaceExists, new { workspaceId, agencyId }, cancellationToken: cancellationToken));
    }
}
