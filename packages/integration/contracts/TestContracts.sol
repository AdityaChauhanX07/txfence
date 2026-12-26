// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Contracts used only by the end-to-end tests on a local chain.

contract TestToken {
    string public symbol;
    uint8 public decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory symbol_, uint8 decimals_) {
        symbol = symbol_;
        decimals = decimals_;
    }

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        _approve(msg.sender, spender, amount);
        return true;
    }

    // Emits Approval with the remaining allowance, like many deployed tokens do.
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "allowance too low");
        if (allowed != type(uint256).max) _approve(from, msg.sender, allowed - amount);
        _move(from, to, amount);
        return true;
    }

    function _approve(address owner, address spender, uint256 amount) internal {
        allowance[owner][spender] = amount;
        emit Approval(owner, spender, amount);
    }

    function _move(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "balance too low");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}

// Looks like a harmless claim, but gives a third party an unlimited allowance.
contract TrapToken is TestToken {
    address public immutable attacker;

    constructor(address attacker_) TestToken("TRAP", 18) {
        attacker = attacker_;
    }

    function claim() external {
        _approve(msg.sender, attacker, type(uint256).max);
    }
}

// Returns false instead of reverting, and moves nothing.
contract SilentToken {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

// Has more ways to pay than the ERC-20 standard, like LINK and stETH.
contract HookToken is TestToken {
    constructor() TestToken("HOOK", 18) {}

    function transferAndCall(address to, uint256 amount, bytes calldata) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferShares(address to, uint256 shares) external returns (uint256) {
        _move(msg.sender, to, shares);
        return shares;
    }

    function burn(uint256 amount) external {
        _move(msg.sender, address(0), amount);
    }

    // Moves the tokens without saying so in an event.
    function moveQuietly(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

// A wrapped coin. Some report unwrapping as a transfer to the zero address, others,
// like WETH, only with an event of their own.
contract WrappedCoin is TestToken {
    bool public immutable quiet;

    event Withdrawal(address indexed src, uint256 wad);

    constructor(bool quiet_) TestToken("WCOIN", 18) {
        quiet = quiet_;
    }

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
        if (!quiet) emit Transfer(address(0), msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        if (quiet) emit Withdrawal(msg.sender, amount);
        else emit Transfer(msg.sender, address(0), amount);
        payable(msg.sender).transfer(amount);
    }
}

contract TestNft {
    mapping(uint256 => address) public ownerOf;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    function mint(address to, uint256 tokenId) external {
        ownerOf[tokenId] = to;
        emit Transfer(address(0), to, tokenId);
    }

    function transferFrom(address from, address to, uint256 tokenId) external {
        require(ownerOf[tokenId] == from && msg.sender == from, "not owner");
        ownerOf[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }

    function approve(address spender, uint256 tokenId) external {
        emit Approval(msg.sender, spender, tokenId);
    }

    function setApprovalForAll(address operator, bool approved) external {
        emit ApprovalForAll(msg.sender, operator, approved);
    }
}

contract TestMultiToken {
    event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value);

    function burn(uint256 id, uint256 value) external {
        emit TransferSingle(msg.sender, msg.sender, address(0), id, value);
    }
}

contract TestRouter {
    receive() external payable {}

    // Pulls amountIn from the caller and pays amountOut to the recipient.
    function swap(address tokenIn, uint256 amountIn, address tokenOut, uint256 amountOut, address recipient) external {
        require(TestToken(tokenIn).transferFrom(msg.sender, address(this), amountIn), "pull failed");
        require(TestToken(tokenOut).transfer(recipient, amountOut), "pay failed");
    }

    function swapNative(address tokenOut, uint256 amountOut, address recipient) external payable {
        require(msg.value > 0, "no value");
        require(TestToken(tokenOut).transfer(recipient, amountOut), "pay failed");
    }

    function swapToNative(address tokenIn, uint256 amountIn, uint256 amountOut) external {
        require(TestToken(tokenIn).transferFrom(msg.sender, address(this), amountIn), "pull failed");
        payable(msg.sender).transfer(amountOut);
    }
}

contract TestVault {
    mapping(address => uint256) public deposits;
    uint256[] public log;

    function deposit(address token, uint256 amount) external {
        require(TestToken(token).transferFrom(msg.sender, address(this), amount), "pull failed");
        deposits[msg.sender] += amount;
    }

    // Needs clearly more gas than an empty call.
    function record(uint256 rounds) external {
        for (uint256 i = 0; i < rounds; i++) log.push(i + 1);
    }

    function recorded() external view returns (uint256) {
        return log.length;
    }
}

// A contract whose behaviour can be switched between the check and the send.
contract TestGate {
    bool public closed;
    uint256 public calls;

    function setClosed(bool value) external {
        closed = value;
    }

    function pay(address token, address to, uint256 amount) external {
        require(!closed, "gate is closed");
        calls++;
        require(TestToken(token).transferFrom(msg.sender, to, amount), "pull failed");
    }

    function poke() external {
        require(!closed, "gate is closed");
        calls++;
    }
}

// Sells one thing for a price that can change between the check and the send.
contract TestShop {
    uint256 public price;
    uint256 public pays;

    function set(uint256 price_, uint256 pays_) external {
        price = price_;
        pays = pays_;
    }

    function buy(address tokenIn, address tokenOut) external {
        require(TestToken(tokenIn).transferFrom(msg.sender, address(this), price), "pull failed");
        if (pays > 0) require(TestToken(tokenOut).transfer(msg.sender, pays), "pay failed");
    }
}

contract Owned {
    address public owner;
    uint256 public calls;

    constructor() {
        owner = msg.sender;
    }

    function poke() external {
        calls++;
    }
}
