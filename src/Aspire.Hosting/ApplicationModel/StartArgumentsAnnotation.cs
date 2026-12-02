// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

using System.Collections.Frozen;
using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;

namespace Aspire.Hosting.ApplicationModel;

/// <summary>
/// Represents an annotation that describes the arguments requested when a resource is started with the start command.
/// </summary>
/// <remarks>
/// <para>
/// The arguments are used as the invocation arguments of the resource's start command, so the dashboard prompts for them
/// and API clients, such as the Aspire CLI and MCP tools, can pass them by name or position.
/// </para>
/// <para>
/// The values used for the current or most recent start are available from <see cref="Values"/> before the resource is
/// started, so environment and command-line argument callbacks can read them. Values are stored per resource, not per
/// replica: when replicas are started with different values, every replica that evaluates its callbacks afterwards sees
/// the most recent values.
/// </para>
/// </remarks>
[Experimental("ASPIRESTARTARGUMENTS001", UrlFormat = "https://aka.ms/aspire/diagnostics/{0}")]
[DebuggerDisplay("Type = {GetType().Name,nq}, Arguments = {Arguments.Count}")]
public sealed class StartArgumentsAnnotation : IResourceAnnotation
{
    private readonly Lock _lock = new();
    private FrozenDictionary<string, string?> _values;

    /// <summary>
    /// Initializes a new instance of the <see cref="StartArgumentsAnnotation"/> class.
    /// </summary>
    /// <param name="arguments">The arguments requested when the resource is started. The value of each input is used as its default. The inputs are copied.</param>
    /// <param name="validateArguments">An optional callback that validates the argument values before the resource is started.</param>
    /// <exception cref="ArgumentNullException">Thrown when <paramref name="arguments"/> or one of its items is <see langword="null"/>.</exception>
    /// <exception cref="ArgumentException">Thrown when an input has no name, uses <see cref="InputType.File"/>, or has the same name as another input.</exception>
    public StartArgumentsAnnotation(IReadOnlyList<InteractionInput> arguments, Func<InputsDialogValidationContext, Task>? validateArguments = null)
    {
        ArgumentNullException.ThrowIfNull(arguments);

        var values = new Dictionary<string, string?>(StringComparers.InteractionInputName);
        var definitions = new InteractionInput[arguments.Count];
        for (var i = 0; i < arguments.Count; i++)
        {
            var argument = arguments[i];
            ArgumentNullException.ThrowIfNull(argument, nameof(arguments));

            if (string.IsNullOrWhiteSpace(argument.Name))
            {
                throw new ArgumentException("Start arguments must have a name.", nameof(arguments));
            }

            if (argument.InputType == InputType.File)
            {
                throw new ArgumentException($"Start argument '{argument.Name}' uses {nameof(InputType)}.{nameof(InputType.File)}, which isn't supported for start arguments.", nameof(arguments));
            }

            if (!values.TryAdd(argument.Name, argument.Value))
            {
                throw new ArgumentException($"Duplicate start argument name '{argument.Name}' found. Argument names must be unique.", nameof(arguments));
            }

            // A secret default is kept only in the stored values so it isn't sent to clients with the command definition.
            definitions[i] = argument.CloneDefinition(argument.InputType == InputType.SecretText ? null : argument.Value, argument.Required);
        }

        Arguments = Array.AsReadOnly(definitions);
        ValidateArguments = validateArguments;
        _values = values.ToFrozenDictionary(StringComparers.InteractionInputName);
    }

    /// <summary>
    /// Gets copies of the arguments requested when the resource is started, with their default values.
    /// </summary>
    /// <remarks>
    /// The value of <see cref="InputType.SecretText"/> inputs is always <see langword="null"/> here; a secret default is
    /// only available from <see cref="Values"/>.
    /// </remarks>
    public IReadOnlyList<InteractionInput> Arguments { get; }

    /// <summary>
    /// Gets the callback that validates the argument values before the resource is started.
    /// </summary>
    public Func<InputsDialogValidationContext, Task>? ValidateArguments { get; }

    /// <summary>
    /// Gets a snapshot of the argument values, keyed by input name, used for the current or most recent start of the resource.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Until the resource is started with the start command, the values are the defaults from the inputs. Restarting the
    /// resource, and starting it without supplying values, reuses the most recent values.
    /// </para>
    /// <para>
    /// A <see cref="InputType.SecretText"/> value is never sent back to clients as a pre-filled value. Submitting an empty
    /// secret keeps the stored one, so a stored secret can't be cleared through the start command.
    /// </para>
    /// </remarks>
    public IReadOnlyDictionary<string, string?> Values => Volatile.Read(ref _values);

    // Returns fresh inputs pre-filled with the stored values. The start command reads this every time it publishes or
    // executes, so the shared definitions are never mutated.
    internal IReadOnlyList<InteractionInput> CreateCommandArguments()
    {
        var values = Values;
        var inputs = new InteractionInput[Arguments.Count];
        for (var i = 0; i < inputs.Length; i++)
        {
            var argument = Arguments[i];
            var value = values[argument.Name];
            inputs[i] = argument.InputType == InputType.SecretText
                ? argument.CloneDefinition(null, argument.Required && string.IsNullOrEmpty(value))
                : argument.CloneDefinition(value, argument.Required);
        }

        return inputs;
    }

    internal void SetValues(InteractionInputCollection arguments)
    {
        lock (_lock)
        {
            var values = new Dictionary<string, string?>(_values, StringComparers.InteractionInputName);
            foreach (var argument in Arguments)
            {
                if (!arguments.TryGetByName(argument.Name, out var input))
                {
                    continue;
                }

                if (argument.InputType == InputType.SecretText && string.IsNullOrEmpty(input.Value))
                {
                    continue;
                }

                values[argument.Name] = input.Value;
            }

            Volatile.Write(ref _values, values.ToFrozenDictionary(StringComparers.InteractionInputName));
        }
    }
}
