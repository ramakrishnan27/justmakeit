using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Platform.Contact.Controllers;
using Platform.Contact.DTOs;
using Platform.Contact.Interfaces;
using Platform.Contact.Models;
using Platform.Contact.Services;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Contact.Tests;

file static class Make
{
    public static readonly Guid Agency = Guid.NewGuid();
    public static readonly Guid User = Guid.NewGuid();
    public static readonly Guid Workspace = Guid.NewGuid();
    public static readonly DateTimeOffset Now = new(2026, 11, 30, 12, 0, 0, TimeSpan.Zero);

    public static ITenantContext Tenant(params string[] permissions)
    {
        var tenant = Substitute.For<ITenantContext>();
        tenant.RequireAgencyId().Returns(Agency);
        tenant.RequireUserId().Returns(User);
        tenant.HasPermission(Arg.Any<string>()).Returns(call => permissions.Contains(call.Arg<string>()));
        return tenant;
    }

    public static ITenantContext Everything() => Tenant([.. PermissionKeys.All]);
}

public sealed class ContactTableTests
{
    [Fact]
    public void TheLimitsAndStatusesAreTheTablesOwn()
    {
        using var stream = typeof(Platform.Infrastructure.Data.WorkspaceSql).Assembly
            .GetManifestResourceStream("Migrations.020_campaigns.sql")!;
        using var reader = new StreamReader(stream);
        var script = Regex.Replace(reader.ReadToEnd(), @"\r\n", "\n");

        Assert.Contains($"char_length(full_name) BETWEEN 1 AND {ContactRules.MaxText}", script);
        Assert.Contains($"status IN ({string.Join(", ", ContactStatuses.All.Select(status => $"'{status}'"))})", script);
    }
}

public sealed class ContactIdentityTests
{
    private static ContactValues Row(string name, string? email = null, string? mobile = null) =>
        new(name, email, mobile, null, null, null, null);

    private static ContactKeyRow Stored(string name, string email = "", string mobile = "") =>
        new() { Id = Guid.NewGuid(), FullName = name, Email = email, Mobile = mobile };

    [Fact]
    public void TheSameEmailIsTheSameCustomer_AndWithoutOneTheNameAndTheMobileAre()
    {
        var asha = Stored("Asha", "a@example.com", "9876543210");
        var ravi = Stored("Ravi", mobile: "9876543211");

        var (changed, added) = ContactIdentity.Sort(
            [asha, ravi],
            [
                Row("Asha Raman", "a@example.com"),
                Row("RAVI", mobile: "9876543211"),
                Row("Ravi", mobile: "9999999999"),
                Row("Ravi"),
                Row("Asha", mobile: "9876543210")
            ]);

        Assert.Equal([asha.Id, ravi.Id], changed.Select(change => change.Id));
        // Another number, no number, and a row without the address of a contact that has one are other people.
        Assert.Equal(3, added.Count);
    }

    [Fact]
    public void OfSeveralStoredContactsWithOneAddress_TheFirstReadIsChanged()
    {
        var newest = Stored("A", "a@example.com");
        var older = Stored("B", "a@example.com");

        var (changed, added) = ContactIdentity.Sort([newest, older], [Row("C", "a@example.com")]);

        Assert.Equal(newest.Id, Assert.Single(changed).Id);
        Assert.Empty(added);
    }
}

public sealed class ContactImportTests
{
    private const string Header = "Customer Name,Customer Email,Mobile Number,Location,Product Name,Client Name,Status\n";

    private static Task<ContactFile> ReadAsync(string csv) =>
        ContactImport.ReadAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), CancellationToken.None);

    [Fact]
    public async Task ARowIsCleanedUp()
    {
        var file = await ReadAsync(Header + " Asha ,ASHA@Example.com,+91 (98765) 43-210,Chennai,Pro,Acme,ACTIVE\n");

        var row = Assert.Single(file.Rows);
        Assert.Equal(new ContactValues("Asha", "asha@example.com", "+919876543210", "Chennai", "Pro", "Acme", "active"), row);
        Assert.Equal(0, file.Rejected);
    }

    [Fact]
    public async Task TheSampleFileIsAccepted() => Assert.Single((await ReadAsync(ContactImport.SampleCsv)).Rows);

    [Theory]
    [InlineData("Customer Name\nAsha\nRavi Kumar\n")]
    [InlineData("name\nAsha\nRavi Kumar\n")]
    [InlineData("Customer Name,Customer Email,Mobile Number\nAsha,,\nRavi Kumar,,\n")]
    public async Task OnlyTheNameHasToBeThere(string csv)
    {
        var file = await ReadAsync(csv);

        Assert.Equal(0, file.Rejected);
        Assert.Equal(["Asha", "Ravi Kumar"], file.Rows.Select(row => row.FullName));
        Assert.All(file.Rows, row => Assert.Equal(new ContactValues(row.FullName, null, null, null, null, null, null), row));
    }

    [Fact]
    public async Task OtherSpellingsOfTheHeadings_AnyOrder_AndColumnsItDoesNotKnow_AreUnderstood()
    {
        // An older file still has its UID column: it is ignored.
        var file = await ReadAsync(
            "status;client_name;product;city;phone;email;name;uid\nactive;Acme;Pro;Salem;9876543210;a@example.com;Asha;C-1\n");

        Assert.Equal(
            new ContactValues("Asha", "a@example.com", "9876543210", "Salem", "Pro", "Acme", "active"), Assert.Single(file.Rows));
    }

    [Theory]
    [InlineData(",a@example.com,9876543210,L,P,C,active", "Customer Name is empty.")]
    [InlineData("A,nope,9876543210,L,P,C,active", "Customer Email is not an email address.")]
    [InlineData("A,a@example.com,12345,L,P,C,active", "Mobile Number")]
    [InlineData("A,a@example.com,9.19877E+11,L,P,C,active", "Mobile Number")]
    [InlineData("A,a@example.com,9876543210,L,P,C,gold", "Status must be")]
    [InlineData("\"A\nB\",a@example.com,9876543210,L,P,C,active", "must be on one line")]
    public async Task ABadRowIsLeftOutAndSaysWhy(string line, string expected)
    {
        var file = await ReadAsync(Header + line + "\n");

        Assert.Empty(file.Rows);
        Assert.Contains(expected, Assert.Single(file.Problems).Message);
    }

    [Fact]
    public async Task TheSameCustomerTwiceInAFileIsLeftOut()
    {
        var file = await ReadAsync(
            "name,email,mobile\nAsha,a@example.com,\nOther,A@EXAMPLE.com,\nRavi,,9876543210\nRAVI,,98765 43210\nRavi,,\n");

        Assert.Equal(["Asha", "Ravi", "Ravi"], file.Rows.Select(row => row.FullName));
        Assert.Equal(
            ["The email address is already used by an earlier row of this file.",
             "An earlier row of this file has the same name and mobile number."],
            file.Problems.Select(problem => problem.Message));
    }

    [Fact]
    public async Task OnlyTheFirstHundredProblemsAreListed()
    {
        var csv = new StringBuilder(Header).Append("A,a@example.com,,,,,\n");
        for (var i = 0; i < 150; i++)
        {
            csv.Append("A,a@example.com,,,,,\n");
        }

        var file = await ReadAsync(csv.ToString());

        Assert.Single(file.Rows);
        Assert.Equal(150, file.Rejected);
        Assert.Equal(ContactImport.MaxProblemsReported, file.Problems.Count);
        Assert.Equal(3, file.Problems[0].Row);
    }

    [Fact]
    public async Task AFileWithoutTheNameColumnIsRefused()
    {
        var error = await Assert.ThrowsAsync<BadRequestException>(() => ReadAsync("Email,Mobile\na@example.com,9876543210\n"));

        Assert.Equal("csv_missing_columns", error.Code);
        Assert.Equal("The file is missing these columns: Customer Name.", error.Message);
    }

    [Theory]
    [InlineData("")]
    [InlineData(Header)]
    public async Task AFileWithNoRowsIsRefused(string csv) =>
        Assert.Equal("csv_empty", (await Assert.ThrowsAsync<BadRequestException>(() => ReadAsync(csv))).Code);
}

public sealed class ContactServiceTests
{
    private readonly IContactRepository _repository = Substitute.For<IContactRepository>();

    public ContactServiceTests()
    {
        _repository.OrganizationHasContactsAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.ImportAsync(default, default, default, default!, default).ReturnsForAnyArgs(new ContactImportCounts(1, 0));
    }

    private ContactService Service(ITenantContext? tenant = null) =>
        new(_repository, tenant ?? Make.Everything(), NullLogger<ContactService>.Instance);

    private static MemoryStream Csv() => new(Encoding.UTF8.GetBytes(ContactImport.SampleCsv));

    [Fact]
    public async Task ReadingAndChangingNeedTheirOwnPermissions()
    {
        var viewer = Service(Make.Tenant(PermissionKeys.ContactsView));

        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.ImportAsync(Make.Workspace, Csv(), 10, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.DeleteAsync(Guid.NewGuid(), default));
        await Assert.ThrowsAsync<ForbiddenException>(
            () => Service(Make.Tenant()).ListAsync(new ContactListQuery(Make.Workspace), default));
    }

    [Fact]
    public async Task AFileIsImportedIntoTheChosenWorkspaceOfTheCallersOrganization()
    {
        var result = await Service().ImportAsync(Make.Workspace, Csv(), 100, default);

        Assert.Equal((1, 0, 0), (result.Added, result.Updated, result.Rejected));
        await _repository.Received(1).ImportAsync(
            Make.Agency, Make.User, Make.Workspace, Arg.Is<IReadOnlyList<ContactValues>>(rows => rows.Count == 1), default);
    }

    private static SaveContactRequest Form(string? email = "A@Example.com", DateTimeOffset? expected = null) => new()
    {
        WorkspaceId = Make.Workspace,
        Name = " Asha ",
        Email = email,
        Mobile = "98765 43210",
        Location = "Chennai",
        ProductName = "Pro",
        ClientName = "Acme",
        Status = "Active",
        ExpectedUpdatedAt = expected
    };

    private void Stored() => _repository.FindAsync(default, default, default, default)
        .ReturnsForAnyArgs(new ContactRow { Id = Guid.NewGuid(), WorkspaceId = Make.Workspace, FullName = "Asha", UpdatedAt = Make.Now });

    [Fact]
    public async Task OneContactIsCheckedAndCleanedAsARowOfAFileIs()
    {
        Stored();
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(ContactWriteResult.Saved);

        await Service().AddAsync(Form(), default);

        await _repository.Received(1).InsertAsync(
            Make.Agency, Make.User, Make.Workspace, Arg.Any<Guid>(),
            new ContactValues("Asha", "a@example.com", "9876543210", "Chennai", "Pro", "Acme", "active"), default);
    }

    [Fact]
    public async Task OnlyTheNameIsRequired()
    {
        Stored();
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(ContactWriteResult.Saved);

        await Service().AddAsync(new SaveContactRequest { WorkspaceId = Make.Workspace, Name = "Asha", Email = "  " }, default);

        await _repository.Received(1).InsertAsync(
            Make.Agency, Make.User, Make.Workspace, Arg.Any<Guid>(),
            new ContactValues("Asha", null, null, null, null, null, null), default);
    }

    [Fact]
    public async Task EveryWrongFieldIsReportedUnderItsOwnName()
    {
        var empty = await Assert.ThrowsAsync<BadRequestException>(() => Service().AddAsync(new SaveContactRequest(), default));
        var wrong = await Assert.ThrowsAsync<BadRequestException>(() => Service().AddAsync(
            new SaveContactRequest
            {
                WorkspaceId = Make.Workspace,
                Name = "A",
                Email = "nope",
                Mobile = "12",
                Location = new string('x', ContactRules.MaxText + 1),
                ProductName = "a\nb",
                ClientName = "a\tb",
                Status = "gold"
            },
            default));

        Assert.Equal(["name", "workspaceId"], empty.Errors!.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(
            ["clientName", "email", "location", "mobile", "productName", "status"],
            wrong.Errors!.Keys.Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(ContactWriteResult.EmailTaken, "contact_exists")]
    [InlineData(ContactWriteResult.Changed, "contact_changed")]
    [InlineData(ContactWriteResult.NotFound, "contact_not_found")]
    public async Task AnEditThatCannotBeWrittenSaysWhy(ContactWriteResult result, string code)
    {
        Stored();
        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(result);

        var error = await Assert.ThrowsAnyAsync<AppException>(
            () => Service().UpdateAsync(Guid.NewGuid(), Form(expected: Make.Now), default));

        Assert.Equal(code, error.Code);
    }

    [Fact]
    public async Task AnEditNeedsAnExistingContactAndTheVersionItStartedFrom()
    {
        await Assert.ThrowsAsync<NotFoundException>(() => Service().UpdateAsync(Guid.NewGuid(), Form(expected: Make.Now), default));

        Stored();
        await Assert.ThrowsAsync<BadRequestException>(() => Service().UpdateAsync(Guid.NewGuid(), Form(), default));
        await _repository.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default, default!, default, default);
    }

    [Fact]
    public async Task AddingAndEditingNeedTheManagePermission()
    {
        var viewer = Service(Make.Tenant(PermissionKeys.ContactsView));

        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.AddAsync(Form(), default));
        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.UpdateAsync(Guid.NewGuid(), Form(), default));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(ContactImport.MaxFileBytes + 1)]
    public async Task AnEmptyOrTooLargeFileIsRefused(long length) =>
        await Assert.ThrowsAsync<BadRequestException>(() => Service().ImportAsync(Make.Workspace, Csv(), length, default));

    [Fact]
    public async Task NothingIsImportedIntoSomebodyElsesWorkspace()
    {
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);

        await Assert.ThrowsAsync<NotFoundException>(() => Service().ImportAsync(Make.Workspace, Csv(), 100, default));
        await _repository.DidNotReceiveWithAnyArgs().ImportAsync(default, default, default, default!, default);
    }

    [Fact]
    public async Task ACreatorIsRefused_WhateverPermissionsTheyHold()
    {
        _repository.OrganizationHasContactsAsync(default, default, default).ReturnsForAnyArgs(false);

        var error = await Assert.ThrowsAsync<ConflictException>(() => Service().AddAsync(Form(), default));

        Assert.Equal("campaigns_not_available", error.Code);
    }

    [Fact]
    public void EveryEndpointNamesAnExistingPermission()
    {
        foreach (var action in typeof(ContactsController).GetMethods(
                     BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            var policy = action.GetCustomAttribute<AuthorizeAttribute>()?.Policy;
            Assert.True(policy?.StartsWith(PolicyNames.PermissionPrefix, StringComparison.Ordinal), action.Name);
            Assert.Contains(policy![PolicyNames.PermissionPrefix.Length..], PermissionKeys.All);
        }
    }
}
