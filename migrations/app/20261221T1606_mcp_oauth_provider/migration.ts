#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2e493859c6cef64dc7a2aec522f1b752ab00b5ffc7ec1907a417e4111219c32a/contract';
import endContract from '../../snapshots/2e493859c6cef64dc7a2aec522f1b752ab00b5ffc7ec1907a417e4111219c32a/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/958595902c0bafc4c45f8fff2c4b4da9abfaf6db5ab6be3e5895b13270e22b3a/contract';
import startContract from '../../snapshots/958595902c0bafc4c45f8fff2c4b4da9abfaf6db5ab6be3e5895b13270e22b3a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'jwks',
        columns: [
          col('alg', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('crv', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('expiresAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('privateKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('publicKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthAccessToken',
        columns: [
          col('authorizationCodeId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('confirmation', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('referenceId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('refreshId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('requestedUserInfoClaims', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resources', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('revoked', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('scopes', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sessionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('token', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthClient',
        columns: [
          col('applicationType', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('backchannelLogoutSessionRequired', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('backchannelLogoutUri', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('clientCredentialsScopes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('clientDiscoveryId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('clientSecret', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('contacts', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('disabled', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('dpopBoundAccessTokens', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('enableEndSession', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('grantTypes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('icon', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('jwks', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('jwksUri', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('metadata', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('policy', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('postLogoutRedirectUris', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('redirectUris', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('referenceId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('requirePKCE', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('responseTypes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('scopes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('skipConsent', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('softwareId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('softwareStatement', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('softwareVersion', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('subjectType', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tokenEndpointAuthMethod', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tos', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('uri', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthClientAssertion',
        columns: [
          col('expiresAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthClientResource',
        columns: [
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('metadata', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('resourceId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthConsent',
        columns: [
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('referenceId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('requestedUserInfoClaims', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resources', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('scopes', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthRefreshToken',
        columns: [
          col('authTime', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('authorizationCodeId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('clientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('confirmation', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('expiresAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('referenceId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('requestedUserInfoClaims', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resources', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('revoked', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('rotatedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('rotationReplayExpiresAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('rotationReplayResponse', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('scopes', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sessionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('token', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'oauthResource',
        columns: [
          col('accessTokenTtl', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('allowedScopes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('customClaims', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('disabled', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('dpopBoundAccessTokensRequired', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('identifier', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('metadata', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('policyVersion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('refreshTokenTtl', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('signingAlgorithm', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('signingKeyId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'oauthAccessToken',
        constraint: 'oauthAccessToken_token_key',
        columns: ['token'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'oauthClient',
        constraint: 'oauthClient_clientId_key',
        columns: ['clientId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'oauthRefreshToken',
        constraint: 'oauthRefreshToken_token_key',
        columns: ['token'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'oauthResource',
        constraint: 'oauthResource_identifier_key',
        columns: ['identifier'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthAccessToken',
        index: 'oauthAccessToken_authorizationCodeId_idx',
        columns: ['authorizationCodeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthAccessToken',
        index: 'oauthAccessToken_clientId_idx',
        columns: ['clientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthAccessToken',
        index: 'oauthAccessToken_refreshId_idx',
        columns: ['refreshId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthAccessToken',
        index: 'oauthAccessToken_sessionId_idx',
        columns: ['sessionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthAccessToken',
        index: 'oauthAccessToken_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthClient',
        index: 'oauthClient_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthClientResource',
        index: 'oauthClientResource_clientId_idx',
        columns: ['clientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthClientResource',
        index: 'oauthClientResource_resourceId_idx',
        columns: ['resourceId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthConsent',
        index: 'oauthConsent_clientId_idx',
        columns: ['clientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthConsent',
        index: 'oauthConsent_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthRefreshToken',
        index: 'oauthRefreshToken_authorizationCodeId_idx',
        columns: ['authorizationCodeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthRefreshToken',
        index: 'oauthRefreshToken_clientId_idx',
        columns: ['clientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthRefreshToken',
        index: 'oauthRefreshToken_sessionId_idx',
        columns: ['sessionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'oauthRefreshToken',
        index: 'oauthRefreshToken_userId_idx',
        columns: ['userId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
