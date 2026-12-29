// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

using Aspire.Cli.EndToEnd.Tests.Helpers;
using Xunit;

namespace Aspire.Cli.EndToEnd.Tests;

/// <summary>
/// Scenarios where the integration host recovers without the user restarting the AppHost.
/// </summary>
public sealed class IntegrationHostLifetimeTests(ITestOutputHelper output) : IntegrationHostLifetimeTestBase(output)
{
    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task RuntimeCrash_ReapsWorkersAndRecoversCommands() => RunScenarioAsync("runtime");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task DependencyInstallCliCrash_ReapsBlockedScriptAndWorkersAndAllowsRestore() => RunScenarioAsync("install");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task GuardianCrash_ReapsBlockedRuntimeAndRecoversCommands() => RunScenarioAsync("supervisor");

    [Fact]
    [CaptureWorkspaceOnFailure]
    public Task StalledInvocation_ReportsFailureReapsWorkersAndRecoversCommandsWithoutReplay() => RunScenarioAsync("stall");
}
