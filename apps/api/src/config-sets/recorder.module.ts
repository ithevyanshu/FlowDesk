import { Global, Module } from '@nestjs/common';
import { ConfigRecorder } from './recorder.service.js';

/**
 * The recorder every setup service calls. Global and without imports of its own, so the services
 * it serves (access rules, fields, ...) can use it while ConfigSetsModule imports them.
 */
@Global()
@Module({ providers: [ConfigRecorder], exports: [ConfigRecorder] })
export class ConfigRecorderModule {}
