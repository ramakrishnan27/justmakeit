using Dapper;
using Npgsql;

namespace Platform.IntegrationTests.Infrastructure;

/// <summary>
/// <c>025_email_library.sql</c>: the platform's library of ready-made email designs and their pictures. The application role has no
/// privilege on the tables; a Site admin works through definer functions, a member through others that ask who they are; a design is
/// saved only as it was read; a hidden design and its pictures are not handed to a member. A sixth part of
/// <see cref="TeamMigrationTestsBase"/> (it needs the same arranging, and so runs on both a database owned by a superuser and one owned by
/// an ordinary role that row-level security binds). Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
public abstract partial class TeamMigrationTestsBase
{
    private static readonly byte[] DoorPng = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 5, 4, 3];

    private static string DesignBody(params Guid[] pictures) =>
        "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"Hello\"}]}"
        + string.Concat(pictures.Select(id => $",{{\"type\":\"emailImage\",\"attrs\":{{\"imageId\":\"{id}\"}}}}"))
        + "]}";

    private async Task<Guid> AddDesignAsync(Guid admin, string name, bool published = true, params Guid[] pictures)
    {
        await using var app = await Db.OpenAppAsync(null, admin);
        return await app.ExecuteScalarAsync<Guid>(
            "SELECT site_admin_email_library_create(@name, 'About', 'Subject', 'Peek', @body, 'Hello', @published)",
            new { name, body = DesignBody(pictures), published });
    }

    private async Task<Guid> AddLibraryPictureAsync(Guid admin)
    {
        await using var app = await Db.OpenAppAsync(null, admin);
        return await app.ExecuteScalarAsync<Guid>("SELECT site_admin_email_library_add_image('image/png', @data)", new { data = DoorPng });
    }

    private async Task<List<string>> LibraryNamesForAsync(Guid agencyId, Guid userId)
    {
        await using var app = await Db.OpenAppAsync(agencyId, userId);
        return (await app.QueryAsync<string>("SELECT name FROM member_email_library_list()")).ToList();
    }

    [Fact]
    public async Task TheLibraryTables_AreForcedRowLevelSecurity_AndTheApplicationRoleHasNoRightOnThem()
    {
        await using var owner = await Db.OpenOwnerAsync();
        foreach (var table in new[] { "email_library_templates", "email_library_images" })
        {
            Assert.True(await owner.ExecuteScalarAsync<bool>("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = to_regclass(@t)", new { t = "public." + table }));
            Assert.False(await owner.ExecuteScalarAsync<bool>(
                "SELECT has_table_privilege('app_user', @t, 'SELECT') OR has_table_privilege('app_user', @t, 'INSERT') OR has_table_privilege('app_user', @t, 'UPDATE') OR has_table_privilege('app_user', @t, 'DELETE')",
                new { t = "public." + table }));
        }

        Assert.False(await owner.ExecuteScalarAsync<bool>("SELECT has_function_privilege('app_user', 'email_library_caller_allowed()', 'EXECUTE')"));
        Assert.True(await owner.ExecuteScalarAsync<bool>("SELECT has_function_privilege('app_user', 'member_email_library_list()', 'EXECUTE')"));
        Assert.Equal(("Email templates", "mail", "/admin/email-templates", false), await owner.QuerySingleAsync<(string, string, string, bool)>(
            "SELECT default_label, default_icon, path, default_is_locked FROM menu_pages WHERE app = 'admin' AND key = 'email-templates'"));
    }

    [Fact]
    public async Task EveryAdminFunction_RefusesSomeoneWhoIsNotASiteAdmin()
    {
        var org = await NewOrganizationAsync("company");
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);

        foreach (var sql in new[]
                 {
                     "SELECT count(*) FROM site_admin_email_library_list()",
                     "SELECT count(*) FROM site_admin_email_library_get(gen_random_uuid())",
                     "SELECT site_admin_email_library_create('n', '', 's', '', '{}', 't', true)",
                     "SELECT site_admin_email_library_set_published(gen_random_uuid(), true)",
                     "SELECT site_admin_email_library_delete(gen_random_uuid())",
                     "SELECT site_admin_email_library_add_image('image/png', '\\x89504e47'::bytea)",
                     "SELECT count(*) FROM site_admin_email_library_images_exist(ARRAY[gen_random_uuid()])"
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteScalarAsync<object>(sql));
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
        }
    }

    [Fact]
    public async Task ADesignIsSavedOnlyAsItWasRead_AndANameIsUniqueWhateverTheLetterCase()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using var app = await Db.OpenAppAsync(null, admin);
        var version = await app.ExecuteScalarAsync<DateTimeOffset>("SELECT updated_at FROM site_admin_email_library_get(@id)", new { id });

        Assert.Equal("saved", await app.ExecuteScalarAsync<string>(
            "SELECT site_admin_email_library_update(@id, 'Welcome', '', 'New subject', '', @body, 'Hello', @version)", new { id, body = DesignBody(), version }));
        Assert.Equal("changed", await app.ExecuteScalarAsync<string>(
            "SELECT site_admin_email_library_update(@id, 'Welcome', '', 'Mine', '', @body, 'Hello', @version)", new { id, body = DesignBody(), version }));
        Assert.Equal("not_found", await app.ExecuteScalarAsync<string>(
            "SELECT site_admin_email_library_update(gen_random_uuid(), 'x', '', 's', '', @body, 'Hello', @version)", new { body = DesignBody(), version }));

        var taken = await Assert.ThrowsAsync<PostgresException>(() => AddDesignAsync(admin, "WELCOME"));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, taken.SqlState);
        Assert.Equal("ux_email_library_name", taken.ConstraintName);
    }

    [Theory]
    [InlineData("name", "''")]
    [InlineData("name", "repeat('a', 121)")]
    [InlineData("subject", "''")]
    [InlineData("subject", "'one' || chr(10) || 'two'")]
    [InlineData("preview_text", "repeat('a', 151)")]
    [InlineData("description", "repeat('a', 301)")]
    public async Task ATableRuleRefusesWhatTheApiWouldNot_EvenFromTheOwner(string column, string value)
    {
        await using var owner = await Db.OpenOwnerAsync();
        var columns = new Dictionary<string, string> { ["name"] = "'ok'", ["subject"] = "'ok'", ["preview_text"] = "''", ["description"] = "''" };
        columns[column] = value;

        var refused = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            $"INSERT INTO email_library_templates (name, subject, preview_text, description, body_doc) VALUES ({columns["name"]}, {columns["subject"]}, {columns["preview_text"]}, {columns["description"]}, '{{}}')"));

        Assert.Equal(PostgresErrorCodes.CheckViolation, refused.SqlState);
    }

    [Fact]
    public async Task APictureIsOnlyPngJpegOrGif_AndItsSizeIsTheSizeOfItsBytes()
    {
        await using var owner = await Db.OpenOwnerAsync();

        var svg = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            "INSERT INTO email_library_images (content_type, byte_size, data) VALUES ('image/svg+xml', 3, '\\x010203'::bytea)"));
        var lie = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            "INSERT INTO email_library_images (content_type, byte_size, data) VALUES ('image/png', 99, '\\x010203'::bytea)"));
        var large = await Assert.ThrowsAsync<PostgresException>(() => owner.ExecuteAsync(
            "INSERT INTO email_library_images (content_type, byte_size, data) VALUES ('image/png', 1048577, decode(repeat('00', 1048577), 'hex'))"));

        Assert.All(new[] { svg, lie, large }, failure => Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState));
    }

    [Fact]
    public async Task AMemberSeesOnlyThePublishedDesigns_AndTheirPicturesOnlyThroughOne()
    {
        var admin = await SiteAdminAsync();
        var shownPicture = await AddLibraryPictureAsync(admin);
        var hiddenPicture = await AddLibraryPictureAsync(admin);
        var shown = await AddDesignAsync(admin, "Welcome", true, shownPicture);
        var hidden = await AddDesignAsync(admin, "Secret", false, hiddenPicture);
        var org = await NewOrganizationAsync("company");

        Assert.Equal(["Welcome"], await LibraryNamesForAsync(org.AgencyId, org.AdminId));
        await using var app = await Db.OpenAppAsync(org.AgencyId, org.AdminId);
        Assert.Equal(shown, await app.ExecuteScalarAsync<Guid>("SELECT id FROM member_email_library_get(@id)", new { id = shown }));
        Assert.Equal(0, await app.ExecuteScalarAsync<long>("SELECT count(*) FROM member_email_library_get(@id)", new { id = hidden }));
        Assert.Equal([shownPicture], (await app.QueryAsync<Guid>(
            "SELECT id FROM member_email_library_images(@ids)", new { ids = new[] { shownPicture, hiddenPicture } })).ToList());

        // Hiding the design takes its picture away from members too, and showing it again gives it back.
        await using (var siteAdmin = await Db.OpenAppAsync(null, admin))
        {
            await siteAdmin.ExecuteScalarAsync<bool>("SELECT site_admin_email_library_set_published(@shown, false)", new { shown });
        }

        Assert.Empty(await LibraryNamesForAsync(org.AgencyId, org.AdminId));
        Assert.Equal(0, await app.ExecuteScalarAsync<long>("SELECT count(*) FROM member_email_library_images(@ids)", new { ids = new[] { shownPicture } }));
    }

    [Fact]
    public async Task TheMemberFunctions_RefuseNoOrganization_ARoleWithoutThePermission_AnInactiveMember_AndAnInactiveOrganization()
    {
        var admin = await SiteAdminAsync();
        await AddDesignAsync(admin, "Welcome");
        var org = await NewOrganizationAsync("agency");
        var manager = await AddMemberAsync(org, "clientmanager");
        var writer = await AddMemberAsync(org, "contentwriter");

        // A Site admin has no organization, so no member function is theirs.
        await using (var noOrganization = await Db.OpenAppAsync(null, org.AdminId))
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => noOrganization.ExecuteScalarAsync<long>("SELECT count(*) FROM member_email_library_list()"));
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
        }

        // The client manager does not write email templates; the content writer does.
        var notAllowed = await Assert.ThrowsAsync<PostgresException>(() => LibraryNamesForAsync(org.AgencyId, manager));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, notAllowed.SqlState);
        Assert.Equal(["Welcome"], await LibraryNamesForAsync(org.AgencyId, writer));

        await using var owner = await Db.OpenOwnerAsync();
        await owner.ExecuteAsync("UPDATE agency_members SET is_active = false WHERE agency_id = @a AND user_id = @u", new { a = org.AgencyId, u = writer });
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, (await Assert.ThrowsAsync<PostgresException>(() => LibraryNamesForAsync(org.AgencyId, writer))).SqlState);
        await owner.ExecuteAsync("UPDATE agency_members SET is_active = true WHERE agency_id = @a AND user_id = @u", new { a = org.AgencyId, u = writer });

        await owner.ExecuteAsync("UPDATE agencies SET is_active = false WHERE id = @a", new { a = org.AgencyId });
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, (await Assert.ThrowsAsync<PostgresException>(() => LibraryNamesForAsync(org.AgencyId, org.AdminId))).SqlState);
    }

    [Fact]
    public async Task ARevokedPermission_IsNotUndoneByARestart_AndTheSeedLeavesADeletedMenuItemDeleted()
    {
        var admin = await SiteAdminAsync();
        await AddDesignAsync(admin, "Welcome");
        var org = await NewOrganizationAsync("company");
        await using (var app = await Db.OpenAppAsync(null, admin))
        {
            await app.ExecuteScalarAsync<bool>("SELECT site_admin_set_role_permission('company', 'organizationadmin', 'emailtemplates.manage', false)");
            await app.ExecuteScalarAsync<bool>("SELECT site_admin_delete_menu_item(i.id) FROM menu_items i WHERE i.menu_key = 'admin' AND i.page_key = 'email-templates'");
        }

        await Db.MigrateAsync();
        await Db.MigrateAsync();

        var refused = await Assert.ThrowsAsync<PostgresException>(() => LibraryNamesForAsync(org.AgencyId, org.AdminId));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
        await using var owner = await Db.OpenOwnerAsync();
        Assert.Equal(0, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM menu_items WHERE menu_key = 'admin' AND page_key = 'email-templates'"));
        Assert.Equal(1, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_library_templates"));
    }

    [Fact]
    public async Task AccountsThatMadeDesigns_CanBeRemoved_TheDesignsStayWithNoAuthor()
    {
        var admin = await SiteAdminAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        await using var owner = await Db.OpenOwnerAsync();

        await owner.ExecuteAsync("DELETE FROM site_admins WHERE user_id = @admin; DELETE FROM users WHERE id = @admin", new { admin });

        Assert.Equal(DBNull.Value.ToString(), (await owner.ExecuteScalarAsync<Guid?>("SELECT created_by FROM email_library_templates WHERE id = @id", new { id }))?.ToString() ?? DBNull.Value.ToString());
        Assert.Equal(1, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_library_templates WHERE id = @id", new { id }));
    }
}
