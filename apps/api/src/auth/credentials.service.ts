import { ConflictException, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { Role, User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async register(input: { email: string; name: string; password: string; roles?: Role[] }): Promise<User> {
    if (await this.usersRepository.findByEmail(input.email)) {
      throw new ConflictException('Email already registered');
    }
    return this.usersRepository.create({
      email: input.email,
      name: input.name,
      roles: input.roles,
      passwordHash: await this.passwordHasher.hash(input.password),
    });
  }

  /** The user, or `null` when the email or the password is wrong. */
  async verify(email: string, password: string): Promise<User | null> {
    const found = await this.usersRepository.findCredentials(email);
    // With no account, verify() checks a dummy hash so timing does not reveal registered emails.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found?.passwordHash) {
      return null;
    }
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.usersRepository.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }

  async setPassword(userId: string, password: string) {
    await this.usersRepository.updatePasswordHash(userId, await this.passwordHasher.hash(password));
  }
}
