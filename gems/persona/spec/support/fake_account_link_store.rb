# In-memory implementation of the Persona::AccountLink storage port, used to
# exercise the decision logic without a database. Mirrors the semantics the
# port documents: create_guest! returns a persona already bound to its
# agent_uid; merge! moves every binding from source to target and retires the
# source persona.
class FakeAccountLinkStore
  FakeUser = Struct.new(:id, keyword_init: true)
  MergePreview = Struct.new(:source_id, :target_id, keyword_init: true)

  attr_reader :users, :account_bindings, :agent_bindings, :bundles

  def initialize
    @next_id = 0
    @users = []
    @account_bindings = [] # { user_id:, provider:, subject: }
    @agent_bindings = []   # { user_id:, agent_uid:, user_agent: }
    @bundles = []          # { id:, a:, b:, scope:, until_at: }
    @next_bundle = 0
  end

  def holder_for(provider:, subject:)
    binding = @account_bindings.find { |b| b[:provider] == provider && b[:subject] == subject }
    binding && user(binding[:user_id])
  end

  def within_transaction
    yield
  end

  def create_guest!(agent_uid:, user_agent: nil)
    guest = FakeUser.new(id: (@next_id += 1))
    @users << guest
    @agent_bindings << { user_id: guest.id, agent_uid: agent_uid, user_agent: user_agent }
    guest
  end

  def add_account_binding!(user, provider:, subject:)
    @account_bindings << { user_id: user.id, provider: provider, subject: subject }
  end

  def agent_binding?(user, agent_uid:)
    @agent_bindings.any? { |b| b[:user_id] == user.id && b[:agent_uid] == agent_uid }
  end

  def add_agent_binding!(user, agent_uid:, user_agent: nil)
    @agent_bindings << { user_id: user.id, agent_uid: agent_uid, user_agent: user_agent }
  end

  def merge_preview(source:, target:)
    MergePreview.new(source_id: source.id, target_id: target.id)
  end

  # --- optional revocation port (docs/spec P-20..P-23, P-24 "list") ---

  # Claim codes the persona has issued and not yet consumed; the port only
  # needs to know whether any remain (P-22a).
  def redeemable_claim_codes
    @redeemable_claim_codes ||= []
  end

  # Named _for like holder_for: a consumer's store object often already has a
  # zero-argument `account_bindings` association, and the port must not
  # collide with it.
  def account_bindings_for(user)
    @account_bindings.select { |b| b[:user_id] == user.id }
                     .map { |b| { provider: b[:provider], subject: b[:subject] } }
  end

  def revoke_account_binding!(user, provider:, subject:)
    before = @account_bindings.length
    @account_bindings.reject! do |b|
      b[:user_id] == user.id && b[:provider] == provider && b[:subject] == subject
    end
    @account_bindings.length < before
  end

  def revoke_agent_binding!(user, agent_uid:)
    before = @agent_bindings.length
    @agent_bindings.reject! { |b| b[:user_id] == user.id && b[:agent_uid] == agent_uid }
    @agent_bindings.length < before
  end

  def agent_bindings_count(user)
    @agent_bindings.count { |b| b[:user_id] == user.id }
  end

  def redeemable_claim_code?(user)
    redeemable_claim_codes.include?(user.id)
  end

  def merge!(source:, target:)
    @agent_bindings.each { |b| b[:user_id] = target.id if b[:user_id] == source.id }
    @account_bindings.each { |b| b[:user_id] = target.id if b[:user_id] == source.id }
    # P-32: the source's bundles move to the target; one between the two is
    # discarded.
    @bundles.reject! { |x| pair?(x, source.id, target.id) }
    @bundles.each do |x|
      x[:a] = target.id if x[:a] == source.id
      x[:b] = target.id if x[:b] == source.id
    end
    @users.delete_if { |u| u.id == source.id }
  end

  # --- optional bundle port (docs/spec P-26..P-32) ---

  def put_bundle!(a, b, scope:, until_at:)
    existing = @bundles.find { |x| pair?(x, a.id, b.id) }
    if existing
      existing[:scope] = scope
      existing[:until_at] = until_at
    else
      @bundles << { id: "bundle-#{@next_bundle += 1}", a: a.id, b: b.id, scope: scope, until_at: until_at }
    end
  end

  def bundle_between(a, b)
    x = @bundles.find { |y| pair?(y, a.id, b.id) }
    x && { scope: x[:scope], until_at: x[:until_at] }
  end

  def bundles_for(user)
    @bundles.select { |x| x[:a] == user.id || x[:b] == user.id }.map do |x|
      Persona::Bundle::Entry.new(id: x[:id], other: user(x[:a] == user.id ? x[:b] : x[:a]),
                                 scope: x[:scope], until_at: x[:until_at])
    end
  end

  def remove_bundle!(user, id:)
    before = @bundles.length
    @bundles.reject! { |x| x[:id] == id && (x[:a] == user.id || x[:b] == user.id) }
    @bundles.length < before
  end

  # Spec helpers (not part of the port).

  def pair?(x, a, b)
    (x[:a] == a && x[:b] == b) || (x[:a] == b && x[:b] == a)
  end

  def user(id)
    @users.find { |u| u.id == id }
  end

  def user_for_agent(agent_uid)
    binding = @agent_bindings.find { |b| b[:agent_uid] == agent_uid }
    binding && user(binding[:user_id])
  end
end
