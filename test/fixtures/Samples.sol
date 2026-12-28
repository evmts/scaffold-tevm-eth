// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract SampleVault {
    error OverLimit(address sender, uint256 requested, uint256 limit);
    event Deposited(address indexed sender, uint256 amount);
    uint256 public balance;

    function check(uint256 amount) public view {
        if (amount > 100) revert OverLimit(msg.sender, amount, 100);
    }

    function deposit(uint256 amount) external {
        emit Deposited(msg.sender, amount);
        check(amount);
        balance += amount;
    }
}

contract SampleRouter {
    event Step(uint8 sequence);

    function check(SampleVault target, uint256 amount) external view {
        target.check(amount);
    }

    function relay(SampleVault target, uint256 amount) external {
        emit Step(1);
        try target.deposit(101) {} catch {
            emit Step(2);
        }
        target.deposit(amount);
        emit Step(3);
    }
}

contract SampleShapes {
    event Changed(address indexed who);
    event Changed(uint256 indexed what);
    event Tagged(string indexed label, bool indexed active);
    function tag(string calldata label) external { emit Tagged(label, true); }

    event Mark(int16 indexed delta, uint256 serial, bytes3 indexed tag, uint256 indexed id);

    function markMany(uint256 id, uint8 count) external {
        for (uint256 i; i < count; ++i) emit Mark(-3, i, 0xAA00BB, id);
    }

    struct Recipient { address who; uint8 tier; }
    struct Row { uint256 amount; Recipient recipient; }
    function quoteRows(Row[] calldata rows) external pure returns (uint256, Recipient memory) {
        return (rows[0].amount, rows[1].recipient);
    }

    struct Entry { int16 delta; address who; }

    function check(uint256 value) external pure returns (uint256) { return value + 1; }
    function check(string memory text) external pure returns (string memory) { return text; }
    function some(Entry[] calldata rows) external pure returns (Entry memory, uint8[2] memory) {
        return (rows[0], [uint8(2), uint8(5)]);
    }
    function echo(bytes calldata blob, bytes3 tag) external pure returns (bytes memory, bytes3) {
        return (blob, tag);
    }
    function amount() external payable returns (uint256) { return msg.value; }
}

contract SampleLink {
    address public immutable vault;
    address public immutable owner;
    address public immutable creator;
    uint256 public immutable seed;

    constructor(address target, address initialOwner, uint256 value) payable {
        require(target.code.length > 0, "Deploy vault first");
        require(msg.value == 1, "Need one wei");
        vault = target;
        owner = initialOwner;
        creator = msg.sender;
        seed = value;
    }
}
