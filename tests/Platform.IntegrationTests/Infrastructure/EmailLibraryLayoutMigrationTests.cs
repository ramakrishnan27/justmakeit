using Dapper;
using Npgsql;

namespace Platform.IntegrationTests.Infrastructure;

/// <summary>
/// <c>026_email_library_layouts.sql</c>: the canvas of a design, kept beside it so the Site admin can open and change it again. Like the
/// library's other tables it is not the application role's: it reads and writes only through two functions that ask for a Site admin, and
/// a member never reaches it. A seventh part of <see cref="TeamMigrationTestsBase"/> (so it runs on a superuser's database and on an
/// ordinary owner's). Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
public abstract partial class TeamMigrationTestsBase
{
    private const string SmallLayout = "{\"frame\":{\"width\":1104,\"height\":1500},\"objects\":[]}";

    [Fact]
    public async Task TheLayoutTable_IsForcedRowLevelSecurity_AndTheApplicationRoleHasNoRightOnIt()
    {
        await using var owner = await Db.OpenOwnerAsync();

        Assert.True(await owner.ExecuteScalarAsync<bool>("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = to_regclass('public.email_library_layouts')"));
        Assert.False(await owner.ExecuteScalarAsync<bool>(
            "SELECT has_table_privilege('app_user', 'public.email_library_layouts', 'SELECT') OR has_table_privilege('app_user', 'public.email_library_layouts', 'INSERT') OR has_table_privilege('app_user', 'public.email_library_layouts', 'UPDATE') OR has_table_privilege('app_user', 'public.email_library_layouts', 'DELETE')"));
        Assert.True(await owner.ExecuteScalarAsync<bool>("SELECT has_function_privilege('app_user', 'site_admin_email_library_layout_get(uuid)', 'EXECUTE')"));
        Assert.True(await owner.ExecuteScalarAsync<bool>("SELECT has_function_privilege('app_user', 'site_admin_email_library_layout_set(uuid, text)', 'EXECUTE')"));
        Assert.False(await owner.ExecuteScalarAsync<bool>("SELECT has_function_privilege('public', 'site_admin_email_library_layout_set(uuid, text)', 'EXECUTE')"));
    }

    [Fact]
    public async Task ALayoutIsKept_ReadBackAsItWasSent_AndReplacedByTheNextOne()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using var app = await Db.OpenAppAsync(null, admin);

        Assert.Null(await app.ExecuteScalarAsync<string?>("SELECT site_admin_email_library_layout_get(@id)", new { id }));
        Assert.True(await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_layout_set(@id, @layout)", new { id, layout = SmallLayout }));
        Assert.Equal(1104, await app.ExecuteScalarAsync<int>("SELECT (site_admin_email_library_layout_get(@id)::jsonb #>> '{frame,width}')::int", new { id }));

        Assert.True(await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_layout_set(@id, @layout)", new { id, layout = "{\"objects\":[1]}" }));
        Assert.Equal(1, await app.ExecuteScalarAsync<int>("SELECT jsonb_array_length(site_admin_email_library_layout_get(@id)::jsonb -> 'objects')", new { id }));
        await using var owner = await Db.OpenOwnerAsync();
        Assert.Equal(1, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_library_layouts WHERE template_id = @id", new { id }));
    }

    [Fact]
    public async Task ALayoutForADesignThatIsNotThere_IsNotKept()
    {
        var admin = await SiteAdminAsync();
        await using var app = await Db.OpenAppAsync(null, admin);

        Assert.False(await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_layout_set(gen_random_uuid(), @layout)", new { layout = SmallLayout }));
        Assert.Null(await app.ExecuteScalarAsync<string?>("SELECT site_admin_email_library_layout_get(gen_random_uuid())"));
    }

    [Fact]
    public async Task BothLayoutFunctions_RefuseSomeoneWhoIsNotASiteAdmin()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        var org = await NewOrganizationAsync("company");
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);

        foreach (var sql in new[]
                 {
                     "SELECT site_admin_email_library_layout_get(@id)",
                     "SELECT site_admin_email_library_layout_set(@id, '{}')"
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteScalarAsync<object>(sql, new { id }));
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
        }
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("\"text\"")]
    [InlineData("3")]
    public async Task ALayoutThatIsNotAnObject_IsRefusedByTheTable_EvenFromTheOwner(string json)
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using var owner = await Db.OpenOwnerAsync();

        var refused = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            "INSERT INTO email_library_layouts (template_id, layout_doc) VALUES (@id, @json::jsonb)", new { id, json }));

        Assert.Equal(PostgresErrorCodes.CheckViolation, refused.SqlState);
    }

    [Fact]
    public async Task ALayoutOverOneMebibyte_IsRefusedByTheTable_EvenFromTheOwner()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using var owner = await Db.OpenOwnerAsync();

        var refused = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            "INSERT INTO email_library_layouts (template_id, layout_doc) VALUES (@id, jsonb_build_object('t', repeat('a', 1048577)))", new { id }));

        Assert.Equal(PostgresErrorCodes.CheckViolation, refused.SqlState);
    }

    [Fact]
    public async Task DeletingADesign_DeletesItsLayout()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using (var app = await Db.OpenAppAsync(null, admin))
        {
            await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_layout_set(@id, @layout)", new { id, layout = SmallLayout });
            await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_delete(@id)", new { id });
        }

        await using var owner = await Db.OpenOwnerAsync();
        Assert.Equal(0, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_library_layouts WHERE template_id = @id", new { id }));
    }

    [Fact]
    public async Task AMemberHasNoWayToReadALayout()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using (var app = await Db.OpenAppAsync(null, admin))
        {
            await app.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_layout_set(@id, @layout)", new { id, layout = SmallLayout });
        }

        var org = await NewOrganizationAsync("company");
        await using var member = await Db.OpenAppAsync(org.AgencyId, org.AdminId);

        var direct = await Assert.ThrowsAsync<PostgresException>(() => member.ExecuteScalarAsync<long>("SELECT count(*) FROM email_library_layouts"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, direct.SqlState);
        // what a member gets of a design has no layout in it
        var results = (await member.QueryAsync<string>("SELECT pg_get_function_result(oid) FROM pg_proc WHERE proname IN ('member_email_library_get', 'member_email_library_list')")).ToList();
        Assert.NotEmpty(results);
        Assert.DoesNotContain(results, result => result.Contains("layout", StringComparison.OrdinalIgnoreCase));
    }
}
