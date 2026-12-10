using Dapper;
using Npgsql;

namespace Platform.IntegrationTests.Infrastructure;

/// <summary>
/// <c>027_email_design_layouts.sql</c>: the canvas of an email a member drew, kept beside the email so the editor can open it again.
/// Two tenant tables (<c>email_template_layouts</c>, <c>campaign_layouts</c>): forced row-level security, one organization never sees or
/// writes another's, a layout goes with its template or campaign, and the application role reads and writes it directly (the services
/// check who may). An eighth part of <see cref="TeamMigrationTestsBase"/> (so it runs on a superuser's database and on an ordinary
/// owner's). Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
public abstract partial class TeamMigrationTestsBase
{
    private const string DesignLayout = "{\"frame\":{\"width\":1104,\"height\":1500},\"objects\":[]}";
    private const string PictureDocument = "{\"type\":\"doc\",\"content\":[]}";

    private async Task<(Guid WorkspaceId, Guid TemplateId, Guid CampaignId)> AddEmailsAsync(Org org)
    {
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);
        var workspaceId = await app.ExecuteScalarAsync<Guid>(
            "INSERT INTO workspaces (agency_id, name) VALUES (@a, 'Product') RETURNING id", new { a = org.AgencyId });
        var templateId = await app.ExecuteScalarAsync<Guid>(
            "INSERT INTO email_templates (agency_id, workspace_id, name, subject, body_doc) VALUES (@a, @w, 'Welcome', 'Welcome', @doc::jsonb) RETURNING id",
            new { a = org.AgencyId, w = workspaceId, doc = PictureDocument });
        var campaignId = await app.ExecuteScalarAsync<Guid>(
            "INSERT INTO campaigns (agency_id, workspace_id, channel, name, subject, body_doc) VALUES (@a, @w, 'email', 'Spring', 'Spring', @doc::jsonb) RETURNING id",
            new { a = org.AgencyId, w = workspaceId, doc = PictureDocument });
        return (workspaceId, templateId, campaignId);
    }

    [Theory]
    [InlineData("email_template_layouts")]
    [InlineData("campaign_layouts")]
    public async Task TheMemberLayoutTables_AreForcedRowLevelSecurity_WithOneTenantPolicy(string table)
    {
        await using var owner = await Db.OpenOwnerAsync();

        Assert.True(await owner.ExecuteScalarAsync<bool>(
            "SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = to_regclass('public.' || @table)", new { table }));
        Assert.Equal(["tenant_isolation"], (await owner.QueryAsync<string>("SELECT polname FROM pg_policy WHERE polrelid = to_regclass('public.' || @table)", new { table })).ToArray());
        Assert.True(await owner.ExecuteScalarAsync<bool>(
            "SELECT has_table_privilege('app_user', 'public.' || @table, 'SELECT') AND has_table_privilege('app_user', 'public.' || @table, 'INSERT') AND has_table_privilege('app_user', 'public.' || @table, 'UPDATE')", new { table }));
    }

    [Fact]
    public async Task ATemplateLayout_IsKeptAndReadBack_ByItsOwnOrganizationOnly()
    {
        var a = await NewOrganizationAsync("company");
        var b = await NewOrganizationAsync("company");
        var (_, templateId, _) = await AddEmailsAsync(a);

        await using (var asA = await Db.OpenAppAsync(a.AgencyId, a.AdminId))
        {
            await asA.ExecuteAsync(
                "INSERT INTO email_template_layouts (template_id, agency_id, layout_doc, updated_by) VALUES (@t, @a, @doc::jsonb, @u)",
                new { t = templateId, a = a.AgencyId, doc = DesignLayout, u = a.AdminId });
            Assert.Equal(1104, await asA.ExecuteScalarAsync<int>(
                "SELECT (layout_doc #>> '{frame,width}')::int FROM email_template_layouts WHERE template_id = @t", new { t = templateId }));
        }

        await using var asB = await Db.OpenAppAsync(b.AgencyId, b.AdminId);
        Assert.Equal(0, await asB.ExecuteScalarAsync<long>("SELECT count(*) FROM email_template_layouts"));
        Assert.Equal(0, await asB.ExecuteAsync("UPDATE email_template_layouts SET layout_doc = '{}'::jsonb"));
        Assert.Equal(0, await asB.ExecuteAsync("DELETE FROM email_template_layouts"));
        await using var nobody = await Db.OpenAppAsync();
        Assert.Equal(0, await nobody.ExecuteScalarAsync<long>("SELECT count(*) FROM email_template_layouts"));
    }

    [Fact]
    public async Task ACampaignLayout_IsKeptAndReadBack_ByItsOwnOrganizationOnly()
    {
        var a = await NewOrganizationAsync("company");
        var b = await NewOrganizationAsync("company");
        var (_, _, campaignId) = await AddEmailsAsync(a);

        await using (var asA = await Db.OpenAppAsync(a.AgencyId, a.AdminId))
        {
            await asA.ExecuteAsync(
                "INSERT INTO campaign_layouts (campaign_id, agency_id, layout_doc, updated_by) VALUES (@c, @a, @doc::jsonb, @u)",
                new { c = campaignId, a = a.AgencyId, doc = DesignLayout, u = a.AdminId });
            Assert.Equal(1, await asA.ExecuteScalarAsync<long>("SELECT count(*) FROM campaign_layouts WHERE campaign_id = @c", new { c = campaignId }));
        }

        await using var asB = await Db.OpenAppAsync(b.AgencyId, b.AdminId);
        Assert.Equal(0, await asB.ExecuteScalarAsync<long>("SELECT count(*) FROM campaign_layouts"));
        Assert.Equal(0, await asB.ExecuteAsync("DELETE FROM campaign_layouts"));
    }

    [Fact]
    public async Task ALayout_CannotBeWrittenForAnotherOrganization_OrAttachedToItsEmail()
    {
        var a = await NewOrganizationAsync("company");
        var b = await NewOrganizationAsync("company");
        var (_, templateId, campaignId) = await AddEmailsAsync(a);
        await using var asB = await Db.OpenAppAsync(b.AgencyId, b.AdminId);

        // another organization's id in the row: row-level security refuses it
        await AssertRefusedAsync(
            () => asB.ExecuteAsync(
                "INSERT INTO email_template_layouts (template_id, agency_id, layout_doc) VALUES (@t, @a, '{}'::jsonb)", new { t = templateId, a = a.AgencyId }),
            PostgresErrorCodes.InsufficientPrivilege);
        await AssertRefusedAsync(
            () => asB.ExecuteAsync(
                "INSERT INTO campaign_layouts (campaign_id, agency_id, layout_doc) VALUES (@c, @a, '{}'::jsonb)", new { c = campaignId, a = a.AgencyId }),
            PostgresErrorCodes.InsufficientPrivilege);
        // the caller's own organization on another organization's campaign: the composite key refuses it
        await AssertRefusedAsync(
            () => asB.ExecuteAsync(
                "INSERT INTO campaign_layouts (campaign_id, agency_id, layout_doc) VALUES (@c, @b, '{}'::jsonb)", new { c = campaignId, b = b.AgencyId }),
            PostgresErrorCodes.ForeignKeyViolation);
        // the same through the template's id: the INSERT ... SELECT the service uses finds nothing under the caller's row-level security
        Assert.Equal(0, await asB.ExecuteAsync(
            "INSERT INTO email_template_layouts (template_id, agency_id, layout_doc) SELECT t.id, t.agency_id, '{}'::jsonb FROM email_templates t WHERE t.id = @t",
            new { t = templateId }));
    }

    [Theory]
    [InlineData("email_template_layouts", "[]")]
    [InlineData("email_template_layouts", "\"text\"")]
    [InlineData("campaign_layouts", "[]")]
    [InlineData("campaign_layouts", "3")]
    public async Task ALayoutThatIsNotAnObject_IsRefusedByTheTable(string table, string json)
    {
        var org = await NewOrganizationAsync("company");
        var (_, templateId, campaignId) = await AddEmailsAsync(org);
        var (key, id) = table == "campaign_layouts" ? ("campaign_id", campaignId) : ("template_id", templateId);
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);

        await AssertRefusedAsync(
            () => app.ExecuteAsync($"INSERT INTO {table} ({key}, agency_id, layout_doc) VALUES (@id, @a, @json::jsonb)", new { id, a = org.AgencyId, json }),
            PostgresErrorCodes.CheckViolation);
    }

    [Theory]
    [InlineData("email_template_layouts")]
    [InlineData("campaign_layouts")]
    public async Task ALayoutOverOneMebibyte_IsRefusedByTheTable(string table)
    {
        var org = await NewOrganizationAsync("company");
        var (_, templateId, campaignId) = await AddEmailsAsync(org);
        var (key, id) = table == "campaign_layouts" ? ("campaign_id", campaignId) : ("template_id", templateId);
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);

        await AssertRefusedAsync(
            () => app.ExecuteAsync(
                $"INSERT INTO {table} ({key}, agency_id, layout_doc) VALUES (@id, @a, jsonb_build_object('t', repeat('a', 1048577)))", new { id, a = org.AgencyId }),
            PostgresErrorCodes.CheckViolation);
    }

    [Fact]
    public async Task ALayout_GoesWithItsTemplateOrCampaign()
    {
        var org = await NewOrganizationAsync("company");
        var (_, templateId, campaignId) = await AddEmailsAsync(org);
        await using (var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId))
        {
            await app.ExecuteAsync("INSERT INTO email_template_layouts (template_id, agency_id, layout_doc) VALUES (@t, @a, @d::jsonb)", new { t = templateId, a = org.AgencyId, d = DesignLayout });
            await app.ExecuteAsync("INSERT INTO campaign_layouts (campaign_id, agency_id, layout_doc) VALUES (@c, @a, @d::jsonb)", new { c = campaignId, a = org.AgencyId, d = DesignLayout });
            await app.ExecuteAsync("DELETE FROM email_templates WHERE id = @t", new { t = templateId });
            await app.ExecuteAsync("DELETE FROM campaigns WHERE id = @c", new { c = campaignId });
            Assert.Equal(0, await app.ExecuteScalarAsync<long>("SELECT count(*) FROM email_template_layouts"));
            Assert.Equal(0, await app.ExecuteScalarAsync<long>("SELECT count(*) FROM campaign_layouts"));
        }
    }

    [Fact]
    public async Task DeletingTheAuthor_KeepsTheLayout_AndForgetsWhoWroteIt()
    {
        var org = await NewOrganizationAsync("company");
        var (_, templateId, _) = await AddEmailsAsync(org);
        await using (var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId))
        {
            await app.ExecuteAsync(
                "INSERT INTO email_template_layouts (template_id, agency_id, layout_doc, updated_by) VALUES (@t, @a, @d::jsonb, @u)",
                new { t = templateId, a = org.AgencyId, d = DesignLayout, u = org.AdminId });
        }

        await using var owner = await Db.OpenOwnerAsync();
        await owner.ExecuteAsync("DELETE FROM agency_members WHERE user_id = @u", new { u = org.AdminId });
        await owner.ExecuteAsync("DELETE FROM users WHERE id = @u", new { u = org.AdminId });

        Assert.Equal(1, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_template_layouts WHERE template_id = @t AND updated_by IS NULL", new { t = templateId }));
    }
}
