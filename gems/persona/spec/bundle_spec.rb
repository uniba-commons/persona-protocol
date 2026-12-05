require 'spec_helper'

# Behaviour around the bundle vectors (conformance/bundle.json): what happens
# without the optional port, and the guards the vectors do not reach.
describe Persona::Bundle do
  let(:store) { FakeAccountLinkStore.new }
  let!(:a) { store.create_guest!(agent_uid: 'agent-a') }
  let!(:b) do
    store.create_guest!(agent_uid: 'agent-b').tap do |u|
      store.add_account_binding!(u, provider: 'idp', subject: 'subject-b')
    end
  end
  let(:identity) { Persona::Oidc::Identity.new(provider: 'idp', subject: 'subject-b') }

  # The same store with the optional bundle port hidden.
  let(:plain) do
    store.dup.tap do |s|
      described_class::STORE_METHODS.each { |m| s.singleton_class.send(:undef_method, m) }
    end
  end

  it 'offers only a merge when the store has no bundle port' do
    expect(described_class.supported?(plain)).to be(false)
    r = Persona::AccountLink.perform(identity: identity, current_user: a, agent_uid: 'agent-a', store: plain)
    expect(r.merge_preview).not_to be_nil
    expect(r.can_bundle).to be(false)
  end

  it 'refuses to confirm a bundle without the port' do
    expect do
      Persona::AccountLink.perform(identity: identity, current_user: a, agent_uid: 'agent-a',
                                   confirm_bundle: { scope: ['x'], until_at: nil }, store: plain)
    end.to raise_error(Persona::ConfigurationError, /bundle port/)
  end

  it 'refuses to confirm a merge and a bundle at once' do
    expect do
      Persona::AccountLink.perform(identity: identity, current_user: a, agent_uid: 'agent-a', confirm_merge: true,
                                   confirm_bundle: { scope: ['x'], until_at: nil }, store: store)
    end.to raise_error(ArgumentError, /not both/)
    expect(store.users.length).to eq(2)
  end

  it 'treats a persona as one person with itself, with no bundle' do
    expect(described_class.one_person?(a: a, b: a, context: {}, covers: ->(*) { false }, store: store)).to be(true)
  end

  it 'needs a joined browser to withdraw or list' do
    r = described_class.withdraw(current_user: nil, id: 'bundle-1', store: store)
    expect([r.withdrawn, r.code]).to eq([false, Persona::NOT_JOINED_CODE])
    expect(described_class.list(current_user: nil, store: store)).to eq([])
  end
end
