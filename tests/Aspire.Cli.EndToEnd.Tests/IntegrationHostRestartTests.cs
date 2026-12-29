// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

using Aspire.Cli.EndToEnd.Tests.Helpers;
using Xunit;

namespace Aspire.Cli.EndToEnd.Tests;

/// <summary>
/// Scenarios where the session stops and the user restarts the AppHost explicitly.
/// </summary>
/// <remarks>
/// CI runs one job per test class, so these are separate from <see cref="IntegrationHostLifetimeTests"/> to run in parallel with it.
/// </remarks>
public sealed class IntegrationHostRestartTests(ITestOutputHelper output) : IntegrationHostLifetimeTestBase(output)
{
    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task ServerCrash_ReapsSessionAndAllowsExplicitRestart() => RunScenarioAsync("server");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task CliCrash_ReapsSessionAndAllowsExplicitRestart() => RunScenarioAsync("cli");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task CrashLoop_SurfacesExhaustedRecoveryAndAllowsExplicitRestart() => RunScenarioAsync("crashloop");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task CallbackOwnerCrash_StopsSessionAndRebuildsCallbacksOnExplicitRestart() => RunScenarioAsync("callback");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task DeferredGuestCallbackOwnerCrash_StopsSessionAndRebuildsRelaysOnExplicitRestart() => RunScenarioAsync("guestcallback");
}
