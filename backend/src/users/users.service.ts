import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { User, UserRole } from './user.entity';
import { Project } from '../projects/project.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { EventsGateway } from '../events/events.gateway';
import { GITHUB_LOGIN } from '../github-releases/github-releases';

const SALT_ROUNDS = 10;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Project)
    private projectsRepository: Repository<Project>,
    private eventsGateway: EventsGateway,
  ) {}

  // Global-by-design - the one remaining caller (TeamsMessageConverterService,
  // matching a Teams @mention to a local account) isn't tenant-scoped yet.
  // That's Phase C's job (general query scoping); until then this can
  // technically match the wrong tenant's user if two tenants share an
  // email, which is why the auth flow below uses findByEmailAndTenant
  // instead of this.
  findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { email } });
  }

  findByEmailAndTenant(email: string, tenantId: number): Promise<User | null> {
    return this.usersRepository.findOne({ where: { email, tenantId } });
  }

  // Safe to use unscoped only for a self-lookup (id came from the caller's
  // own validated JWT `sub`, so it can only ever resolve to their own
  // record) - every other caller must use findByIdAndTenant instead.
  findById(id: number): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id }, relations: ['projects'] });
  }

  findByIdAndTenant(id: number, tenantId: number): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id, tenantId }, relations: ['projects'] });
  }

  count(): Promise<number> {
    return this.usersRepository.count();
  }

  countByTenant(tenantId: number): Promise<number> {
    return this.usersRepository.count({ where: { tenantId } });
  }

  findAll(tenantId: number): Promise<User[]> {
    return this.usersRepository.find({ where: { tenantId }, relations: ['projects'], order: { createdAt: 'DESC' } });
  }

  // Used by the plain registration flow (no role/projects choice there).
  // CC-018: stamp the first login (once; guarded so two logins can't race).
  async markFirstLogin(userId: number, at = new Date()): Promise<void> {
    await this.usersRepository.update({ id: userId, firstLoginAt: IsNull() }, { firstLoginAt: at });
  }

  async create(email: string, passwordHash: string, tenantId: number, fullName?: string, role: UserRole = UserRole.DEVELOPER): Promise<User> {
    const user = this.usersRepository.create({ email, passwordHash, fullName, role, tenantId });
    return this.usersRepository.save(user);
  }

  // Used by an admin via the User Management page - can set role and
  // projects. tenantId is always the calling admin's own tenant, never
  // client-supplied - an admin can only ever create users in their tenant.
  async adminCreate(dto: CreateUserDto, tenantId: number): Promise<User> {
    const existing = await this.findByEmailAndTenant(dto.email, tenantId);
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);
    const projects = await this.resolveProjects(dto.projectIds, tenantId);

    const user = this.usersRepository.create({
      email: dto.email,
      passwordHash,
      fullName: dto.fullName,
      role: dto.role || UserRole.DEVELOPER,
      projects,
      tenantId,
    });

    return this.usersRepository.save(user).then((saved) => {
      this.eventsGateway.emitUserCreated({ id: saved.id, email: saved.email, fullName: saved.fullName, role: saved.role });
      return saved;
    });
  }

  async update(id: number, dto: UpdateUserDto, tenantId: number): Promise<User> {
    const user = await this.findByIdAndTenant(id, tenantId);
    if (!user) {
      throw new NotFoundException(`User #${id} not found`);
    }

    if (dto.fullName !== undefined) user.fullName = dto.fullName;
    if (dto.role !== undefined) user.role = dto.role;
    if (dto.password) user.passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);
    if (dto.projectIds !== undefined) user.projects = await this.resolveProjects(dto.projectIds, tenantId);
    if (dto.githubLogin !== undefined) {
      const login = (dto.githubLogin || '').trim().replace(/^@/, '') || null;
      if (login && !GITHUB_LOGIN.test(login)) throw new BadRequestException('GitHub username: letters, digits and single hyphens, up to 39 characters.');
      user.githubLogin = login;
    }

    try {
      return await this.usersRepository.save(user);
    } catch (err: any) {
      if (err?.code === '23505' || err?.driverError?.code === '23505') throw new ConflictException('That GitHub username is already linked to another user.');
      throw err;
    }
  }

  // Program Manager is a normal role now (ReleaseBot, 2026-08-22) - more
  // than one person can hold it, so this returns all of them rather than
  // a single singleton like the old isProgramManager flag did.
  findProgramManagers(tenantId: number): Promise<User[]> {
    return this.usersRepository.find({ where: { role: UserRole.PROGRAM_MANAGER, tenantId } });
  }

  // Generic role lookup - used by ReleaseBot Phase 1's notifications
  // (QA on a Leadership Request ticket, Administrators on a blocked
  // creation attempt) and expected to grow more callers as later phases
  // add more role-targeted notifications.
  findByRole(role: UserRole, tenantId: number): Promise<User[]> {
    return this.usersRepository.find({ where: { role, tenantId } });
  }

  // Batch lookup for read paths that stamped a userId onto a row (e.g. a
  // QA review's submittedByUserId/reviewedByUserId) and want the current
  // fullName for display without an N+1 query per row.
  findByIds(ids: number[], tenantId: number): Promise<User[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.usersRepository.find({ where: { id: In(ids), tenantId } });
  }

  private async resolveProjects(projectIds: number[] | undefined, tenantId: number): Promise<Project[]> {
    if (!projectIds || projectIds.length === 0) return [];
    return this.projectsRepository.find({ where: { id: In(projectIds), tenantId } });
  }
}
