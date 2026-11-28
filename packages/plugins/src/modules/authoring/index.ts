/**
 * Shared support for the agent and skill authoring modules: the trusted
 * authoring actor gate, and the creator/optimization draft surfaces that are
 * generic over the registry contribution declaring a command. None of it is a
 * plugin and none of it contributes catalog operations by itself.
 */
export * from './gate.js';
export * from './creator.js';
export * from './optimization.js';
export * from './creation.js';
