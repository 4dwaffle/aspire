// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

#pragma warning disable ASPIRESTARTARGUMENTS001 // Start argument APIs are experimental.

using System.Collections.Concurrent;
using Aspire.Hosting.Dcp;
using Aspire.Hosting.Tests.Utils;
using Aspire.Hosting.Utils;
using Microsoft.AspNetCore.InternalTesting;
using Microsoft.Extensions.DependencyInjection;

namespace Aspire.Hosting.Tests;

[Trait("Partition", "2")]
public class StartArgumentsTests(ITestOutputHelper testOutputHelper)
{
    [Fact]
    public void StartCommand_UsesStartArguments()
    {
        Func<InputsDialogValidationContext, Task> validate = _ => Task.CompletedTask;
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image")
            .WithStartArguments([CreateLanguageInput()], validate);
        resource.Resource.AddLifeCycleCommands();

        var commands = resource.Resource.Annotations.OfType<ResourceCommandAnnotation>().ToList();
        var start = Assert.Single(commands, c => c.Name == KnownResourceCommands.StartCommand);
        var input = Assert.Single(start.Arguments);
        Assert.Equal("language", input.Name);
        Assert.Equal("en", input.Value);
        Assert.Same(validate, start.ValidateArguments);

        var restart = Assert.Single(commands, c => c.Name == KnownResourceCommands.RestartCommand);
        Assert.Empty(restart.Arguments);
        Assert.Null(restart.ValidateArguments);
    }

    [Fact]
    public void StartCommand_WithoutStartArguments_HasNoArguments()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");
        resource.Resource.AddLifeCycleCommands();

        var start = Assert.Single(resource.Resource.Annotations.OfType<ResourceCommandAnnotation>(), c => c.Name == KnownResourceCommands.StartCommand);
        Assert.Empty(start.Arguments);
        Assert.Null(start.ValidateArguments);
    }

    [Fact]
    public void WithStartArguments_CalledTwice_ReplacesArguments()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image")
            .WithStartArguments([CreateLanguageInput()])
            .WithStartArguments([new InteractionInput { Name = "size", InputType = InputType.Text, Value = "800x600" }]);

        var annotation = Assert.Single(resource.Resource.Annotations.OfType<StartArgumentsAnnotation>());
        Assert.Equal("size", Assert.Single(annotation.Arguments).Name);
    }

    [Fact]
    public void WithStartArguments_NullArguments_Throws()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");

        Assert.Throws<ArgumentNullException>(() => resource.WithStartArguments(null!));
        Assert.Throws<ArgumentNullException>(() => resource.WithStartArguments([null!]));
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public void WithStartArguments_MissingName_Throws(string name)
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");

        var exception = Assert.Throws<ArgumentException>(() => resource.WithStartArguments([new InteractionInput { Name = name, InputType = InputType.Text }]));

        Assert.StartsWith("Start arguments must have a name.", exception.Message);
    }

    [Fact]
    public void WithStartArguments_FileInput_Throws()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");

        var exception = Assert.Throws<ArgumentException>(() => resource.WithStartArguments([new InteractionInput { Name = "config", InputType = InputType.File }]));

        Assert.StartsWith("Start argument 'config' uses InputType.File, which isn't supported for start arguments.", exception.Message);
    }

    [Fact]
    public void WithStartArguments_DuplicateNames_Throws()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");

        var exception = Assert.Throws<ArgumentException>(() => resource.WithStartArguments(
        [
            new InteractionInput { Name = "language", InputType = InputType.Text },
            new InteractionInput { Name = "Language", InputType = InputType.Text }
        ]));

        Assert.StartsWith("Duplicate start argument name 'Language' found.", exception.Message);
    }

    [Fact]
    public void GetStartArgumentValue_BeforeStart_ReturnsDefaultValue()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image")
            .WithStartArguments([CreateLanguageInput(), new InteractionInput { Name = "user", InputType = InputType.Text }]);

        Assert.Equal("en", resource.Resource.GetStartArgumentValue("language"));
        Assert.Equal("en", resource.Resource.GetStartArgumentValue("LANGUAGE"));
        Assert.Null(resource.Resource.GetStartArgumentValue("user"));
    }

    [Fact]
    public void GetStartArgumentValue_WithoutStartArguments_Throws()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image");

        var exception = Assert.Throws<InvalidOperationException>(() => resource.Resource.GetStartArgumentValue("language"));

        Assert.Equal("Resource 'app' has no start arguments. Configure them with WithStartArguments.", exception.Message);
    }

    [Fact]
    public void GetStartArgumentValue_UnknownName_Throws()
    {
        var builder = DistributedApplication.CreateBuilder();
        var resource = builder.AddContainer("app", "image")
            .WithStartArguments([CreateLanguageInput()]);

        var exception = Assert.Throws<ArgumentException>(() => resource.Resource.GetStartArgumentValue("size"));

        Assert.StartsWith("Resource 'app' has no start argument named 'size'.", exception.Message);
    }

    [Fact]
    public async Task StartCommand_Interactive_PromptsWithPreviousValuesAndStoresValuesBeforeStarting()
    {
        var testInteractionService = new TestInteractionService();
        var languageInput = CreateLanguageInput();
        var (app, resource, dcpExecutor, valuesAtStart) = await StartAppAsync(testInteractionService, languageInput);
        await using var disposeApp = app;

        var resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);

        var interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        var input = Assert.Single(interaction.Inputs);
        Assert.Equal("en", input.Value);
        input.Value = "de";
        interaction.CompletionTcs.SetResult(InteractionResult.Ok(interaction.Inputs));

        var result = await resultTask;
        Assert.True(result.Success, result.Message);
        Assert.Equal(["de"], valuesAtStart);

        resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);

        interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        input = Assert.Single(interaction.Inputs);
        Assert.Equal("de", input.Value);
        interaction.CompletionTcs.SetResult(InteractionResult.Ok(interaction.Inputs));

        result = await resultTask;
        Assert.True(result.Success, result.Message);
        Assert.Equal(["de", "de"], valuesAtStart);
        Assert.Equal([resource.Name, resource.Name], dcpExecutor.StartedResources);

        Assert.Equal("en", languageInput.Value);
        Assert.Equal("en", Assert.Single(resource.Annotations.OfType<StartArgumentsAnnotation>().Single().Arguments).Value);
    }

    [Fact]
    public async Task StartCommand_Interactive_Canceled_DoesNotStartOrChangeValues()
    {
        var testInteractionService = new TestInteractionService();
        var (app, resource, dcpExecutor, _) = await StartAppAsync(testInteractionService);
        await using var disposeApp = app;

        var resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);

        var interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        Assert.Single(interaction.Inputs).Value = "de";
        interaction.CompletionTcs.SetResult(InteractionResult.Cancel<InteractionInputCollection>());

        var result = await resultTask;
        Assert.True(result.Canceled);
        Assert.Empty(dcpExecutor.StartedResources);
        Assert.Equal("en", resource.GetStartArgumentValue("language"));
    }

    [Fact]
    public async Task StartCommand_WhileWaiting_PromptsAndStoresValuesWithoutStartingInDcp()
    {
        var testInteractionService = new TestInteractionService();
        var (app, resource, dcpExecutor, _) = await StartAppAsync(testInteractionService);
        await using var disposeApp = app;
        await app.Services.GetRequiredService<ResourceNotificationService>()
            .PublishUpdateAsync(resource, s => s with { State = KnownResourceStates.Waiting });

        var resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);

        var interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        Assert.Single(interaction.Inputs).Value = "de";
        interaction.CompletionTcs.SetResult(InteractionResult.Ok(interaction.Inputs));

        var result = await resultTask;
        Assert.True(result.Success, result.Message);

        // The orchestrator releases a waiting resource by moving it to Starting; DCP starts it once its dependencies are ready.
        Assert.Empty(dcpExecutor.StartedResources);
        Assert.Equal("de", resource.GetStartArgumentValue("language"));
    }

    [Fact]
    public async Task StartCommand_NonInteractiveWithNamedArguments_StoresValues()
    {
        var (app, resource, _, valuesAtStart) = await StartAppAsync();
        await using var disposeApp = app;

        var result = await StartWithLanguageAsync(app, resource, "fr");

        Assert.True(result.Success, result.Message);
        Assert.Equal(["fr"], valuesAtStart);
        Assert.Equal("fr", resource.GetStartArgumentValue("language"));
    }

    [Fact]
    public async Task StartCommand_NonInteractiveWithPositionalArguments_StoresValues()
    {
        var (app, resource, _, valuesAtStart) = await StartAppAsync();
        await using var disposeApp = app;

        var (arguments, errorMessage) = app.ResourceCommands.CreateCommandArguments(resource.Name, KnownResourceCommands.StartCommand, orderedArgumentValues: ["de"]);
        Assert.Null(errorMessage);

        var result = await app.ResourceCommands.ExecuteCommandAsync(
            resource.Name,
            KnownResourceCommands.StartCommand,
            new ResourceCommandExecutionOptions { Arguments = arguments, ArgumentsProvided = true, NonInteractive = true },
            CancellationToken.None).DefaultTimeout();

        Assert.True(result.Success, result.Message);
        Assert.Equal(["de"], valuesAtStart);
    }

    [Fact]
    public async Task StartCommand_NonInteractiveWithoutArguments_UsesPreviousValues()
    {
        var (app, resource, _, valuesAtStart) = await StartAppAsync();
        await using var disposeApp = app;

        var result = await StartWithLanguageAsync(app, resource, "fr");
        Assert.True(result.Success, result.Message);

        result = await app.ResourceCommands.ExecuteCommandAsync(resource, KnownResourceCommands.StartCommand).DefaultTimeout();

        Assert.True(result.Success, result.Message);
        Assert.Equal(["fr", "fr"], valuesAtStart);
    }

    [Fact]
    public async Task StartCommand_InvalidArguments_DoesNotStartOrChangeValues()
    {
        var (app, resource, dcpExecutor, _) = await StartAppAsync(validateArguments: context =>
        {
            var language = context.Inputs["language"];
            if (language.Value == "xx")
            {
                context.AddValidationError(language, "Unsupported language.");
            }

            return Task.CompletedTask;
        });
        await using var disposeApp = app;

        var result = await StartWithLanguageAsync(app, resource, "xx");

        Assert.False(result.Success);
        var invalidArgument = Assert.Single(result.InvalidArguments!);
        Assert.Equal("Unsupported language.", Assert.Single(invalidArgument.ValidationErrors));
        Assert.Empty(dcpExecutor.StartedResources);
        Assert.Equal("en", resource.GetStartArgumentValue("language"));
    }

    [Fact]
    public async Task RestartCommand_ReusesPreviousValuesWithoutPrompting()
    {
        var testInteractionService = new TestInteractionService();
        var (app, resource, _, valuesAtStart) = await StartAppAsync(testInteractionService);
        await using var disposeApp = app;

        var result = await StartWithLanguageAsync(app, resource, "fr");
        Assert.True(result.Success, result.Message);

        result = await ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.RestartCommand);

        Assert.True(result.Success, result.Message);
        Assert.False(testInteractionService.Interactions.Reader.TryRead(out _));
        Assert.Equal(["fr", "fr"], valuesAtStart);
    }

    [Fact]
    public async Task StartCommand_SecretTextArgument_IsStoredButNeverPrefilled()
    {
        var testInteractionService = new TestInteractionService();
        var tokenInput = new InteractionInput { Name = "token", InputType = InputType.SecretText, Value = "initial", Required = true };
        var (app, resource, _, _) = await StartAppAsync(testInteractionService, tokenInput);
        await using var disposeApp = app;

        Assert.Equal("initial", resource.GetStartArgumentValue("token"));
        Assert.Null(Assert.Single(resource.Annotations.OfType<StartArgumentsAnnotation>().Single().Arguments).Value);

        var resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);
        var interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        var input = Assert.Single(interaction.Inputs);
        Assert.Null(input.Value);
        Assert.False(input.Required);
        input.Value = "s3cr3t";
        interaction.CompletionTcs.SetResult(InteractionResult.Ok(interaction.Inputs));
        Assert.True((await resultTask).Success);
        Assert.Equal("s3cr3t", resource.GetStartArgumentValue("token"));

        resultTask = ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.StartCommand);
        interaction = await testInteractionService.Interactions.Reader.ReadAsync().DefaultTimeout();
        Assert.Null(Assert.Single(interaction.Inputs).Value);
        interaction.CompletionTcs.SetResult(InteractionResult.Ok(interaction.Inputs));
        Assert.True((await resultTask).Success);
        Assert.Equal("s3cr3t", resource.GetStartArgumentValue("token"));

        Assert.True((await ExecuteInteractiveAsync(app, resource.Name, KnownResourceCommands.RestartCommand)).Success);
        Assert.Equal("s3cr3t", resource.GetStartArgumentValue("token"));

        var result = await app.ResourceCommands.ExecuteCommandAsync(resource, KnownResourceCommands.StartCommand).DefaultTimeout();
        Assert.True(result.Success, result.Message);
        Assert.Equal("s3cr3t", resource.GetStartArgumentValue("token"));

        var start = resource.Annotations.OfType<ResourceCommandAnnotation>().Single(c => c.Name == KnownResourceCommands.StartCommand);
        Assert.Null(Assert.Single(start.Arguments).Value);
    }

    [Fact]
    public async Task StartCommand_Replicas_ShareMostRecentValues()
    {
        var (app, resource, _, valuesAtStart) = await StartAppAsync(replicaIds: ["app-abc", "app-def"]);
        await using var disposeApp = app;

        Assert.True((await StartReplicaWithLanguageAsync(app, "app-abc", "de")).Success);
        Assert.True((await StartReplicaWithLanguageAsync(app, "app-def", "fr")).Success);

        Assert.Equal(["de", "fr"], valuesAtStart);
        Assert.Equal("fr", resource.GetStartArgumentValue("language"));

        static Task<ExecuteCommandResult> StartReplicaWithLanguageAsync(DistributedApplication app, string replicaId, string language) =>
            app.ResourceCommands.ExecuteCommandAsync(
                replicaId,
                KnownResourceCommands.StartCommand,
                new ResourceCommandExecutionOptions { ArgumentValues = new Dictionary<string, string?> { ["language"] = language }, ArgumentsProvided = true, NonInteractive = true },
                CancellationToken.None).DefaultTimeout();
    }

    private static Task<ExecuteCommandResult> ExecuteInteractiveAsync(DistributedApplication app, string resourceId, string commandName) =>
        app.ResourceCommands.ExecuteCommandAsync(
            resourceId,
            commandName,
            new ResourceCommandExecutionOptions { NonInteractive = false },
            CancellationToken.None).DefaultTimeout();

    private static Task<ExecuteCommandResult> StartWithLanguageAsync(DistributedApplication app, TestResource resource, string language) =>
        app.ResourceCommands.ExecuteCommandAsync(
            resource,
            KnownResourceCommands.StartCommand,
            new Dictionary<string, string?> { ["language"] = language },
            CancellationToken.None).DefaultTimeout();

    private async Task<(DistributedApplication App, TestResource Resource, TestDcpExecutor DcpExecutor, ConcurrentQueue<string?> ValuesAtStart)> StartAppAsync(
        TestInteractionService? interactionService = null,
        InteractionInput? input = null,
        Func<InputsDialogValidationContext, Task>? validateArguments = null,
        string[]? replicaIds = null)
    {
        var builder = TestDistributedApplicationBuilder.Create(testOutputHelper);
        builder.Configuration[KnownConfigNames.VersionCheckDisabled] = "true";
        if (interactionService is not null)
        {
            builder.Services.AddSingleton<IInteractionService>(interactionService);
        }

        input ??= CreateLanguageInput();
        var resource = builder.AddResource(new TestResource("app"))
            .WithExplicitStart()
            .WithStartArguments([input], validateArguments);
        resource.Resource.AddLifeCycleCommands();

        var dcpNames = replicaIds ?? [resource.Resource.Name];
        if (replicaIds is not null)
        {
            resource.Resource.Annotations.Add(new DcpInstancesAnnotation([.. replicaIds.Select((id, index) => new DcpInstance(id, id[(id.IndexOf('-') + 1)..], index))]));
        }

        var valuesAtStart = new ConcurrentQueue<string?>();
        var dcpExecutor = new TestDcpExecutor
        {
            OnStartResourceAsync = (reference, _) =>
            {
                valuesAtStart.Enqueue(reference.ModelResource.GetStartArgumentValue(input.Name));
                return Task.CompletedTask;
            }
        };
        foreach (var dcpName in dcpNames)
        {
            dcpExecutor.AddResource(resource.Resource, dcpName);
        }

        builder.Services.AddSingleton<IDcpExecutor>(dcpExecutor);

        var app = builder.Build();
        await app.StartAsync().DefaultTimeout();

        // TestDcpExecutor doesn't raise the events that publish initial resource state, and commands addressed by
        // resource id need a published state to resolve the resource.
        var notifications = app.Services.GetRequiredService<ResourceNotificationService>();
        foreach (var dcpName in dcpNames)
        {
            await notifications.PublishUpdateAsync(resource.Resource, dcpName, s => s with { State = KnownResourceStates.NotStarted });
        }

        return (app, resource.Resource, dcpExecutor, valuesAtStart);
    }

    private static InteractionInput CreateLanguageInput() => new()
    {
        Name = "language",
        Label = "Language",
        InputType = InputType.Choice,
        Options = [new("en", "English"), new("de", "German"), new("fr", "French"), new("xx", "Unsupported")],
        Value = "en",
        Required = true
    };

    private sealed class TestResource(string name) : Resource(name);
}
